"""Puente experimental de LibreOffice original en Win32."""

# ruff: noqa: E402
# En Win32, la ruta de DLL debe configurarse antes de importar PyUNO.
import ctypes as c
from ctypes import wintypes
from itertools import chain
import json
import os
from pathlib import Path
import queue
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import zipfile

# CPython >= 3.8 no busca las dependencias de pyuno.pyd en PATH.
dll_directory = os.add_dll_directory(sys.argv[1])

from xml.sax.saxutils import escape
from xml.etree import ElementTree

import uno
from com.sun.star.beans import PropertyValue
from com.sun.star.document.MacroExecMode import NEVER_EXECUTE
from com.sun.star.document.UpdateDocMode import NO_UPDATE
from com.sun.star.frame.FrameSearchFlag import ALL
from com.sun.star.lang.SystemDependent import SYSTEM_WIN32
from com.sun.star.uno import Exception as UnoException


DOCUMENTS = {
    "writer": ("swriter", "odt", "com.sun.star.text.TextDocument"),
    "calc": ("scalc", "ods", "com.sun.star.sheet.SpreadsheetDocument"),
    "impress": ("simpress", "odp", "com.sun.star.presentation.PresentationDocument"),
    "draw": ("sdraw", "odg", "com.sun.star.drawing.DrawingDocument"),
    "base": ("sdatabase", "odb", "com.sun.star.sdb.OfficeDatabaseDocument"),
    "math": ("smath", "odf", "com.sun.star.formula.FormulaProperties"),
}
FILTERS = {
    "odt": "writer8", "docx": "Office Open XML Text",
    "ods": "calc8", "xlsx": "Calc MS Excel 2007 XML",
    "odp": "impress8", "pptx": "Impress MS PowerPoint 2007 XML",
    "odg": "draw8", "odb": "StarOffice XML (Base)", "odf": "math8",
}
FRAME_NAME = "AtlantiumProbe"
DISABLED_COMMANDS = (
    "Open", "OpenUrl", "OpenFromWriter", "OpenFromCalc", "OpenFromImpress",
    "OpenFromDraw", "OpenRemote", "RecentFileList", "Reload", "NewDoc",
    "CompareDocuments", "MergeDocuments", "InsertFile", "InsertSheetFromFile",
    "NewDocDirect", "NewMenu", "New", "NewFromTemplate", "Save", "SaveAll", "SaveAs",
    "SaveAsRemote", "SaveACopy", "Export", "ExportTo", "ExportToPDF",
    "ExportDirectToPDF", "InsertDoc", "InsertGraphic", "InsertObject",
    "InsertPlugin", "InsertSound", "InsertVideo", "InsertAVMedia",
    "InsertExternalDataSource", "ExternalDataSource", "LinkToExternalData",
    "Import", "ImportFromFile", "ImportFormula", "ImportMathML",
    "ImportFromMathML", "InsertFromFile", "ImportData", "XMLSource",
    "OpenHyperlink", "MacroDialog", "RunMacro", "ConfigureDialog",
    "OptionsTreeDialog", "PackAndGo", "SendMail", "SendMailDocAsPDF",
    "CloseDoc", "CloseWin", "Quit", "UpdateAll", "UpdateLink", "EditLinks",
)


def configure_profile(profile):
    user = profile / "user"
    user.mkdir()
    entries = "".join(
        '<node oor:name="' + escape(command) + '" oor:op="replace">'
        '<prop oor:name="Command" oor:op="fuse"><value>' +
        escape(command) + '</value></prop></node>'
        for command in DISABLED_COMMANDS
    )
    (user / "registrymodifications.xcu").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Commands/Execute/Disabled">' +
        entries + '</item>'
        '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
        '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>'
        '</item></oor:items>',
        encoding="utf-8",
    )


class TemporaryProfile:
    def __enter__(self):
        self.path = Path(tempfile.mkdtemp(prefix="atlantium-lo-perfil-"))
        return self.path

    def __exit__(self, _type, _value, _traceback):
        for attempt in range(20):
            try:
                shutil.rmtree(self.path)
                break
            except FileNotFoundError:
                if not self.path.exists():
                    break
                if attempt == 19:
                    raise
            except PermissionError:
                if attempt == 19:
                    raise
            time.sleep(0.15)


class Win32Slot:
    def __init__(self, parent):
        self.window = c.c_void_p(parent).value
        self.peer = None
        self.visible = False
        self.stop_focus = threading.Event()
        self.user32 = c.WinDLL("user32", use_last_error=True)
        hwnd, uint, boolean = wintypes.HWND, wintypes.UINT, wintypes.BOOL
        signatures = {
            "SetThreadDpiAwarenessContext": (wintypes.HANDLE, [wintypes.HANDLE]),
            "GetWindowThreadProcessId": (wintypes.DWORD, [hwnd, c.POINTER(wintypes.DWORD)]),
            "GetAncestor": (hwnd, [hwnd, uint]),
            "GetForegroundWindow": (hwnd, []),
            "IsWindowEnabled": (boolean, [hwnd]),
            "IsWindowVisible": (boolean, [hwnd]),
            "GetDpiForWindow": (uint, [hwnd]),
            "GetClientRect": (boolean, [hwnd, c.POINTER(wintypes.RECT)]),
            "GetWindowRect": (boolean, [hwnd, c.POINTER(wintypes.RECT)]),
            "ClientToScreen": (boolean, [hwnd, c.POINTER(wintypes.POINT)]),
            "SetWindowPos": (boolean, [hwnd, hwnd, c.c_int, c.c_int, c.c_int, c.c_int, uint]),
        }
        for name, (result, args) in signatures.items():
            fn = getattr(self.user32, name)
            fn.restype, fn.argtypes = result, args
        # -4 es DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2. Solo afecta al auxiliar.
        if not self.user32.SetThreadDpiAwarenessContext(c.c_void_p(-4)):
            raise c.WinError(c.get_last_error())
        if not self.user32.GetDpiForWindow(self.window):
            raise RuntimeError("Electron no proporcionó un HWND válido.")

    def attach(self, peer):
        handle = peer.getWindowHandle(uno.ByteSequence(b""), SYSTEM_WIN32)
        if not isinstance(handle, int) or not handle:
            raise RuntimeError("LibreOffice no devolvió un HWND para el XWindowPeer.")
        self.handle = c.c_void_p(handle).value
        # GA_PARENT verifica la relación real de ventana hija. El propietario no cuenta.
        if self.user32.GetAncestor(self.handle, 1) != self.window:
            raise RuntimeError("El HWND de LibreOffice no es hijo directo del HWND de Electron.")
        pid = wintypes.DWORD()
        if not self.user32.GetWindowThreadProcessId(self.handle, c.byref(pid)):
            raise c.WinError(c.get_last_error())
        print(f"PID auxiliar UNO {os.getpid()} · PID LibreOffice {pid.value}", flush=True)
        self.peer = peer
        self.focus_thread = threading.Thread(target=self.watch_focus, args=(pid.value,), daemon=True)
        self.focus_thread.start()

    def watch_focus(self, office_pid):
        previous = None
        while not self.stop_focus.wait(0.05):
            foreground = self.user32.GetForegroundWindow()
            if not foreground:
                # Windows puede pasar por un instante sin ventana activa al cerrar un diálogo.
                continue
            if previous and foreground == self.window and self.visible:
                dialog, owner = previous
                if (owner == office_pid and not self.user32.IsWindowVisible(dialog)
                        and self.user32.IsWindowEnabled(self.handle)
                        and self.user32.IsWindowVisible(self.handle)
                        and self.user32.GetForegroundWindow() == self.window):
                    try:
                        self.peer.setFocus()
                        print("Foco devuelto al editor tras el diálogo Win32", flush=True)
                    except UnoException as error:
                        print(f"No se pudo devolver el foco al editor: {error}", file=sys.stderr, flush=True)
            if not previous or previous[0] != foreground:
                pid = wintypes.DWORD()
                self.user32.GetWindowThreadProcessId(foreground, c.byref(pid))
                previous = foreground, pid.value

    def close(self):
        self.stop_focus.set()
        if self.peer:
            self.focus_thread.join(timeout=1)

    def show(self, bounds):
        if self.user32.GetAncestor(self.handle, 1) != self.window:
            raise RuntimeError("LibreOffice dejó de ser una ventana hija de Electron.")
        x, y, width, height = bounds
        client = wintypes.RECT()
        if not self.user32.GetClientRect(self.window, c.byref(client)):
            raise c.WinError(c.get_last_error())
        if x + width > client.right + 2 or y + height > client.bottom + 2:
            self.hide()
            print(f"Área Win32 fuera del cliente: {bounds} · {client.right}×{client.bottom}", flush=True)
            return False
        # HWND_TOP, SWP_NOACTIVATE | SWP_NOOWNERZORDER. Mantiene el foco actual.
        if not self.user32.SetWindowPos(self.handle, None, *bounds, 0x0010 | 0x0200):
            raise c.WinError(c.get_last_error())
        if not self.visible:
            self.peer.setVisible(True)
            self.visible = True

        origin, rect = wintypes.POINT(), wintypes.RECT()
        if not (self.user32.ClientToScreen(self.window, c.byref(origin)) and
                self.user32.GetWindowRect(self.handle, c.byref(rect))):
            raise c.WinError(c.get_last_error())
        actual = (rect.left - origin.x, rect.top - origin.y, rect.right - rect.left, rect.bottom - rect.top)
        parent_dpi = self.user32.GetDpiForWindow(self.window)
        child_dpi = self.user32.GetDpiForWindow(self.handle)
        print(f"Win32 · objetivo {tuple(bounds)} · HWND {actual} · DPI {parent_dpi}/{child_dpi}", flush=True)
        if any(abs(target - measured) > 2 for target, measured in zip(bounds, actual)):
            self.hide()
            raise RuntimeError("Windows no colocó el editor dentro del área solicitada.")
        return True

    def hide(self):
        if self.visible:
            self.peer.setVisible(False)
            self.visible = False


def option(name, value):
    item = PropertyValue()
    item.Name, item.Value = name, value
    return item


def service(ctx, name):
    return ctx.ServiceManager.createInstanceWithContext(name, ctx)


def uno_address():
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        return f"socket,host=127.0.0.1,port={reservation.getsockname()[1]}"


def connect(address, process):
    resolver = service(uno.getComponentContext(), "com.sun.star.bridge.UnoUrlResolver")
    for _ in range(100):
        try:
            return resolver.resolve(f"uno:{address};urp;StarOffice.ComponentContext")
        except uno.getClass("com.sun.star.connection.NoConnectException"):
            if process.poll() is not None:
                break
            time.sleep(0.1)
    raise RuntimeError("El proceso auxiliar de LibreOffice no aceptó la conexión UNO.")


def check_embedded_database(path):
    # Base no abre conexiones externas en este flujo.
    with zipfile.ZipFile(path) as archive:
        content = archive.getinfo("content.xml")
        if content.file_size > 4 * 1024 * 1024:
            raise RuntimeError("La configuraci?n de la base de datos es demasiado grande.")
        root = ElementTree.fromstring(archive.read(content))
        ns = "{urn:oasis:names:tc:opendocument:xmlns:database:1.0}"
        href = "{http://www.w3.org/1999/xlink}href"
        resources = [node.get(href) for node in root.iter(ns + "connection-resource")]
        if resources != ["sdbc:embedded:firebird"]:
            raise RuntimeError("Base solo admite bases de datos Firebird incrustadas.")


def document(ctx, desktop, frame, output, module, mode, ext):
    factory, native_ext, service_name = DOCUMENTS[module]
    settings = [option("MacroExecutionMode", NEVER_EXECUTE), option("UpdateDocMode", NO_UPDATE)]
    url = "private:factory/" + factory
    if mode == "create" and module == "base":
        database = service(ctx, "com.sun.star.sdb.OfficeDatabaseDocument")
        database.DataSource.URL = "sdbc:embedded:firebird"
        path = output / "base.odb"
        database.storeAsURL(path.as_uri(), ())
        database.close(True)
        url = path.as_uri()
    elif mode != "create":
        if mode == "recover":
            # Conservar el ?ltimo borrador v?lido hasta guardado o descarte.
            ext = native_ext
            path = output / ("restored." + ext)
            shutil.copyfile(output / ("draft." + ext), path)
        else:
            path = output / ("input." + ext)
        if module == "base":
            check_embedded_database(path)
        url = path.as_uri()
        settings.append(option("FilterName", FILTERS[ext]))
    model = desktop.loadComponentFromURL(url, FRAME_NAME, ALL, tuple(settings))
    if not model or model.getCurrentController().getFrame() != frame:
        raise RuntimeError(f"{module} no se abri? en el frame solicitado.")
    if not model.supportsService(service_name):
        raise RuntimeError("El contenido no coincide con el m?dulo seleccionado.")
    if mode == "recover":
        model.setModified(True)
    return model


def read_commands(messages):
    try:
        for line in sys.stdin:
            messages.put(json.loads(line))
    finally:
        messages.put(["eof"])


def commands(messages, module, initial=False):
    while True:
        try:
            data = messages.get(timeout=None if initial else 0.5)
        except queue.Empty:
            yield ["poll"]
            continue
        if data in (["eof"], ["hide"], ["close"], ["saved"], ["save-failed"], ["discard"]):
            yield data
        elif (isinstance(data, list) and len(data) == 3 and data[0] == "export"
              and type(data[2]) is int and data[2] > 0
              and (data[1] == DOCUMENTS[module][1] or
                   data[1] == {"writer": "docx", "calc": "xlsx", "impress": "pptx"}.get(module))):
            yield data
        elif (isinstance(data, list) and len(data) == 5 and data[0] == "view"
              and all(type(value) is int and 0 <= value <= 32768 for value in data[1:])
              and min(data[3:]) >= 100):
            yield data
        else:
            raise RuntimeError("Mensaje inesperado del lanzador.")


def export(model, path, ext):
    model.storeToURL(path.as_uri(), (option("FilterName", FILTERS[ext]), option("Overwrite", True)))
    with path.open("r+b") as result:
        os.fsync(result.fileno())


def snapshot(model, output, module):
    ext = DOCUMENTS[module][1]
    staging = output / ("pending." + ext)
    try:
        export(model, staging, ext)
        os.replace(staging, output / ("draft." + ext))
    except (OSError, UnoException):
        print("Borrador no guardado", flush=True)


def request_close(action, desktop, model, output, module, dirty):
    docs = desktop.getComponents().createEnumeration()
    open_docs = []
    while docs.hasMoreElements():
        open_docs.append(docs.nextElement())
    # El auxiliar conserva abiertos los documentos extra que LibreOffice haya creado.
    if any(item != model for item in open_docs):
        print("Cierre bloqueado", flush=True)
        return False
    if model in open_docs:
        if action == "close" and dirty:
            print("Cambios pendientes", flush=True)
            return False
        if action == "discard":
            model.setModified(False)
        model.close(True)
    try:
        if not desktop.terminate():
            print("Cierre bloqueado", flush=True)
            return False
    except uno.getClass("com.sun.star.lang.DisposedException"):
        pass
    if action == "discard":
        (output / ("draft." + DOCUMENTS[module][1])).unlink(missing_ok=True)
    return True


def wait_for_office(process):
    try:
        return process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        # El cargador oficial crea soffice.bin. Termina solo el árbol de esta sonda.
        taskkill = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
        subprocess.run([str(taskkill), "/PID", str(process.pid), "/T", "/F"],
                       stdout=subprocess.DEVNULL, timeout=5, creationflags=subprocess.CREATE_NO_WINDOW)
        return process.wait(timeout=5)


def contain_process_tree():
    # El auxiliar entra en el Job antes de arrancar LibreOffice, de modo que
    # sus descendientes se cierran aunque el auxiliar termine abruptamente.
    class BasicLimits(c.Structure):
        _fields_ = [
            ("ProcessTime", c.c_int64), ("JobTime", c.c_int64),
            ("Flags", wintypes.DWORD), ("MinWorkingSet", c.c_size_t),
            ("MaxWorkingSet", c.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", c.c_size_t), ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class ExtendedLimits(c.Structure):
        _fields_ = [
            ("Basic", BasicLimits), ("IoCounters", c.c_uint64 * 6),
            ("ProcessMemoryLimit", c.c_size_t), ("JobMemoryLimit", c.c_size_t),
            ("PeakProcessMemoryUsed", c.c_size_t), ("PeakJobMemoryUsed", c.c_size_t),
        ]

    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [c.c_void_p, wintypes.LPCWSTR]
    kernel.CreateJobObjectW.restype = wintypes.HANDLE
    kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, c.c_int, c.c_void_p, wintypes.DWORD]
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    job = kernel.CreateJobObjectW(None, None)
    limits = ExtendedLimits()
    limits.Basic.Flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not job:
        raise c.WinError(c.get_last_error())
    if not (kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits))
            and kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess())):
        error = c.WinError(c.get_last_error())
        kernel.CloseHandle(job)
        raise error
    # Windows cierra el handle al salir de este proceso.


def run(program, output, module, parent, mode, ext):
    contain_process_tree()
    slot = Win32Slot(parent)
    try:
        messages = queue.Queue()
        threading.Thread(target=read_commands, args=(messages,), daemon=True).start()
        first = next(commands(messages, module, initial=True))
        if first == ["eof"]:
            return
        if first[0] != "view":
            raise RuntimeError("El primer mensaje debe definir el área de LibreOffice.")
        with TemporaryProfile() as directory:
            address = uno_address()
            configure_profile(Path(directory))
            process = subprocess.Popen([
                str(program / "soffice.exe"),
                "-env:UserInstallation=" + Path(directory).as_uri(),
                "--norestore", "--nodefault", "--nofirststartwizard", "--nologo",
                f"--accept={address};urp;StarOffice.ServiceManager",
            ], cwd=program, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
            desktop = None
            try:
                ctx = connect(address, process)
                desktop = service(ctx, "com.sun.star.frame.Desktop")
                toolkit = service(ctx, "com.sun.star.awt.Toolkit")
                peer = uno.invoke(toolkit, "createSystemChild", (
                    uno.Any("hyper", c.c_int64(slot.window).value), uno.ByteSequence(b""), SYSTEM_WIN32,
                ))
                if not peer:
                    raise RuntimeError("XSystemChildFactory no devolvió un XWindowPeer.")
                slot.attach(peer)
                frame = service(ctx, "com.sun.star.frame.Frame")
                frame.initialize(peer)
                frame.setName(FRAME_NAME)
                desktop.getFrames().append(frame)
                model = None
                last_dirty = False
                exported_dirty = False
                updated = 0
                for action, *args in chain((first,), commands(messages, module)):
                    dirty = bool(model and model.isModified())
                    if dirty != last_dirty:
                        print("Modificado" if dirty else "Sin cambios", flush=True)
                        last_dirty = dirty
                    now = time.monotonic()
                    if dirty and (now - updated >= 3 or action in ("eof", "export")):
                        snapshot(model, output, module)
                        updated = now
                    if action == "eof":
                        break
                    if action == "poll":
                        continue
                    if action == "view":
                        if slot.show(args) is False:
                            continue
                        if model is None:
                            model = document(ctx, desktop, frame, output, module, mode, ext)
                            if not slot.show(args):
                                continue
                            print("Documento listo", flush=True)
                        print("Área nativa", *args, flush=True)
                    elif action == "hide":
                        slot.hide()
                        print("Área nativa oculta", flush=True)
                    elif action == "export":
                        try:
                            save_ext, request = args
                            export(model, output / ("export." + save_ext), save_ext)
                            exported_dirty = dirty
                            model.setModified(False)
                            print(f"Exportado {request}", flush=True)
                        except (OSError, UnoException):
                            print(f"Error de exportación {request}", flush=True)
                    elif action == "saved":
                        if model.isModified():
                            snapshot(model, output, module)
                        else:
                            (output / ("draft." + DOCUMENTS[module][1])).unlink(missing_ok=True)
                        exported_dirty = False
                    elif action == "save-failed":
                        if exported_dirty:
                            model.setModified(True)
                        exported_dirty = False
                    else:
                        try:
                            if request_close(action, desktop, model, output, module, dirty):
                                break
                        except UnoException as error:
                            if process.poll() is not None:
                                break
                            print(error, file=sys.stderr, flush=True)
                            print("Cierre bloqueado", flush=True)
            finally:
                if desktop and process.poll() is None:
                    try:
                        desktop.terminate()
                    except UnoException:
                        pass
                exit_code = wait_for_office(process)
            if exit_code:
                raise RuntimeError(f"LibreOffice terminó con código {exit_code}.")
    finally:
        slot.close()


if __name__ == "__main__":
    if sys.argv[2:] == ["--detect"]:
        service(uno.getComponentContext(), "com.sun.star.bridge.UnoUrlResolver")
    else:
        program, output, module, parent, mode, ext = sys.argv[1:]
        run(Path(program), Path(output), module, int(parent), mode, ext)
