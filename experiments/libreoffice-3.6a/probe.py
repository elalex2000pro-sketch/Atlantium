"""Sonda local para los binarios originales de LibreOffice bajo X11."""

import ctypes as c
from itertools import chain
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import uuid

import uno
from com.sun.star.beans import PropertyValue
from com.sun.star.document.MacroExecMode import NEVER_EXECUTE
from com.sun.star.document.UpdateDocMode import NO_UPDATE
from com.sun.star.frame.FrameSearchFlag import ALL
from com.sun.star.lang.SystemDependent import SYSTEM_XWINDOW


DOCUMENTS = {
    "writer": ("swriter", "odt"),
    "calc": ("scalc", "ods"),
    "impress": ("simpress", "odp"),
    "draw": ("sdraw", "odg"),
    "base": ("sdatabase", "odb"),
    "math": ("smath", "odf"),
}
TEXT = "Documento sintético 3.6A"
FORMULA = "x^2 + y^2 = z^2"
FRAME_NAME = "AtlantiumProbe"


class NativeSlot:
    def __init__(self, parent):
        self.x11 = c.CDLL("libX11.so.6")
        display, window, integer, size = c.c_void_p, c.c_ulong, c.c_int, c.c_uint
        signatures = {
            "XOpenDisplay": (display, [c.c_char_p]),
            "XCreateSimpleWindow": (window, [display, window, integer, integer,
                                           size, size, size, window, window]),
            "XMoveResizeWindow": (integer, [display, window, integer, integer, size, size]),
            "XMapWindow": (integer, [display, window]),
            "XUnmapWindow": (integer, [display, window]),
            "XSync": (integer, [display, integer]),
            "XCloseDisplay": (integer, [display]),
        }
        for name, (result, args) in signatures.items():
            fn = getattr(self.x11, name)
            fn.restype, fn.argtypes = result, args
        self.display = self.x11.XOpenDisplay(None)
        if not self.display:
            raise RuntimeError("No se pudo abrir la conexión X11.")
        self.window = self.x11.XCreateSimpleWindow(
            self.display, parent, 0, 0, 1, 1, 0, 0, 0,
        )
        self.visible = False

    def show(self, bounds):
        self.x11.XMoveResizeWindow(self.display, self.window, *bounds)
        if not self.visible:
            self.x11.XMapWindow(self.display, self.window)
            self.visible = True
        self.x11.XSync(self.display, 0)

    def hide(self):
        self.x11.XUnmapWindow(self.display, self.window)
        self.x11.XSync(self.display, 0)
        self.visible = False

    def close(self):
        self.x11.XCloseDisplay(self.display)


def option(name, value):
    item = PropertyValue()
    item.Name, item.Value = name, value
    return item


def service(ctx, name):
    return ctx.ServiceManager.createInstanceWithContext(name, ctx)


def connect(pipe, process):
    resolver = service(uno.getComponentContext(), "com.sun.star.bridge.UnoUrlResolver")
    for _ in range(100):
        try:
            return resolver.resolve(f"uno:pipe,name={pipe};urp;StarOffice.ComponentContext")
        except uno.getClass("com.sun.star.connection.NoConnectException"):
            if process.poll() is not None:
                break
            time.sleep(0.1)
    raise RuntimeError("El proceso auxiliar de LibreOffice no aceptó la conexión UNO.")


def change(model, module):
    if module == "writer":
        model.Text.String = TEXT
    elif module == "calc":
        model.Sheets.getByIndex(0).getCellByPosition(0, 0).Value = 36
    elif module in ("impress", "draw"):
        page = model.getDrawPages().getByIndex(0)
        shape = model.createInstance("com.sun.star.drawing.TextShape")
        shape.setPosition(uno.createUnoStruct("com.sun.star.awt.Point", 3000, 3000))
        shape.setSize(uno.createUnoStruct("com.sun.star.awt.Size", 10000, 3000))
        page.add(shape)
        shape.String = TEXT
    elif module == "math":
        model.Formula = FORMULA
    elif module == "base":
        connection = model.DataSource.getConnection("", "")
        try:
            statement = connection.createStatement()
            statement.execute("CREATE TABLE SINTETICA (ID INTEGER PRIMARY KEY)")
            statement.executeUpdate("INSERT INTO SINTETICA VALUES (36)")
        finally:
            connection.close()


def persisted(model, module):
    if module == "writer":
        return model.Text.String == TEXT
    if module == "calc":
        return model.Sheets.getByIndex(0).getCellByPosition(0, 0).Value == 36
    if module in ("impress", "draw"):
        page = model.getDrawPages().getByIndex(0)
        return any(getattr(page.getByIndex(i), "String", "") == TEXT for i in range(page.Count))
    if module == "math":
        return model.Formula == FORMULA
    connection = model.DataSource.getConnection("", "")
    try:
        row = connection.createStatement().executeQuery("SELECT ID FROM SINTETICA")
        return row.next() and row.getInt(1) == 36
    finally:
        connection.close()


def document(ctx, desktop, frame, output, module):
    factory, extension = DOCUMENTS[module]
    path = output / f"{module}.{extension}"
    settings = (option("MacroExecutionMode", NEVER_EXECUTE), option("UpdateDocMode", NO_UPDATE))
    url = "private:factory/" + factory
    if module == "base":
        database = service(ctx, "com.sun.star.sdb.OfficeDatabaseDocument")
        database.DataSource.URL = "sdbc:embedded:firebird"
        database.storeAsURL(path.as_uri(), ())
        database.close(True)
        url = path.as_uri()
    model = desktop.loadComponentFromURL(url, FRAME_NAME, ALL, settings)
    if not model or model.getCurrentController().getFrame() != frame:
        raise RuntimeError(f"{module} no se abrió en el frame solicitado.")
    change(model, module)
    if module == "base":
        model.store()
    else:
        model.storeAsURL(path.as_uri(), ())
    copy = output / f"{module}-reabierto.{extension}"
    shutil.copyfile(path, copy)
    reopened = desktop.loadComponentFromURL(copy.as_uri(), FRAME_NAME, ALL, settings)
    if not reopened or reopened == model or reopened.getCurrentController().getFrame() != frame:
        raise RuntimeError(f"{module} no se reabrió en el mismo frame.")
    if not persisted(reopened, module):
        raise RuntimeError(f"{module} perdió el cambio sintético tras reabrir.")
    if module == "base" and reopened.isModified():
        # Firebird puede marcar el contenedor tras cerrar incluso una consulta de lectura.
        reopened.store()
    menu = "private:resource/menubar/menubar"
    if not frame.getPropertyValue("LayoutManager").isElementVisible(menu):
        raise RuntimeError(f"{module} quedó sin menú nativo.")
    return reopened


def commands():
    for line in sys.stdin:
        data = json.loads(line)
        if data in (["hide"], ["close"], ["save-close"], ["discard"]):
            yield data
        elif (isinstance(data, list) and len(data) == 5 and data[0] == "view"
              and all(type(value) is int and 0 <= value <= 32768 for value in data[1:])
              and min(data[3:]) >= 100):
            yield data
        else:
            raise RuntimeError("Mensaje inesperado del lanzador.")


def request_close(action, desktop, model, output):
    docs = desktop.getComponents().createEnumeration()
    open_docs = []
    while docs.hasMoreElements():
        open_docs.append(docs.nextElement())
    # El auxiliar conserva abiertos los documentos extra que LibreOffice haya creado.
    if any(item != model for item in open_docs):
        print("Cierre bloqueado", flush=True)
        return False
    if model in open_docs:
        if action == "close" and model.isModified():
            print("Cambios pendientes", flush=True)
            return False
        if action == "save-close":
            if not model.getURL().startswith(output.as_uri() + "/"):
                print("Cierre bloqueado", flush=True)
                return False
            model.store()
        model.close(True)
    try:
        if not desktop.terminate():
            print("Cierre bloqueado", flush=True)
            return False
    except uno.getClass("com.sun.star.lang.DisposedException"):
        pass
    return True


def run(program, output, module, parent):
    slot = NativeSlot(parent)
    try:
        pending = commands()
        first = next(pending)
        if first[0] != "view":
            raise RuntimeError("El primer mensaje debe definir el área de LibreOffice.")
        slot.show(first[1:])
        with tempfile.TemporaryDirectory(prefix="atlantium-lo-perfil-") as directory:
            pipe = "atlantium36a" + uuid.uuid4().hex
            process = subprocess.Popen([
                str(program / "soffice"), "-env:UserInstallation=" + Path(directory).as_uri(),
                "--norestore", "--nodefault", "--nofirststartwizard", "--nologo",
                f"--accept=pipe,name={pipe};urp;StarOffice.ServiceManager",
            ], cwd=output, env={**os.environ, "SAL_USE_VCLPLUGIN": "gen"})
            try:
                ctx = connect(pipe, process)
                desktop = service(ctx, "com.sun.star.frame.Desktop")
                toolkit = service(ctx, "com.sun.star.awt.Toolkit")
                peer = toolkit.createSystemChild(
                    uno.Any("hyper", slot.window), uno.ByteSequence(b""), SYSTEM_XWINDOW,
                )
                if not peer:
                    raise RuntimeError("XSystemChildFactory no devolvió un XWindowPeer.")
                frame = service(ctx, "com.sun.star.frame.Frame")
                frame.initialize(peer)
                frame.setName(FRAME_NAME)
                desktop.getFrames().append(frame)
                model = None
                for action, *bounds in chain((first,), pending):
                    if action == "view":
                        slot.show(bounds)
                        if model is None:
                            peer.setVisible(True)
                            model = document(ctx, desktop, frame, output, module)
                            handle = peer.getWindowHandle(uno.ByteSequence(b""), SYSTEM_XWINDOW)
                            print(f"Verificado {module} · Electron {parent:#x} · "
                                  f"X11 {slot.window:#x} → {handle.WindowHandle:#x}", flush=True)
                        print("Área nativa", *bounds, flush=True)
                    elif action == "hide":
                        slot.hide()
                        print("Área nativa oculta", flush=True)
                    else:
                        try:
                            if request_close(action, desktop, model, output):
                                break
                        except uno.Exception as error:
                            if process.poll() is not None:
                                break
                            print(error, file=sys.stderr, flush=True)
                            print("Cierre bloqueado", flush=True)
            finally:
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=5)
    finally:
        slot.close()


if __name__ == "__main__":
    program, output, module, parent = sys.argv[1:]
    run(Path(program), Path(output), module, int(parent))
