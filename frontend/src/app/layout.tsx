import type { Metadata, Viewport } from "next";

import { AppChrome } from "@/components/app-chrome";
import { AppShell } from "@/components/app-shell";
import { AuthProvider } from "@/components/auth-provider";
import { FocusTimerProvider } from "@/components/focus/focus-timer-provider";
import { BootSplash } from "@/components/boot-splash";
import { PreferencesProvider } from "@/components/preferences-provider";
import { PwaRegister } from "@/components/pwa-register";
import { RealtimeProvider } from "@/components/realtime-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { WallpaperBackdrop } from "@/components/wallpaper-backdrop";

import "./design-tokens.css";
import "./globals.css";
import "./v18-theme.css";
import "./interface-style.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: {
    default: "Atlantium",
    template: "%s · Atlantium",
  },
  description:
    "Gestor academico autonomo: planifica tu estudio, organiza apuntes y consulta tu biblioteca, tambien sin conexion.",
  applicationName: "Atlantium",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Atlantium",
    statusBarStyle: "default",
  },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "64x64", type: "image/x-icon" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: "/favicon.ico",
  },
};

// `viewportFit: cover` activa las safe areas de iOS para que la barra inferior
// no quede bajo el indicador de inicio.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Se ejecuta antes de pintar para evitar el destello del tema claro.
const THEME_SCRIPT = `(function(){try{var k="academic-autopilot-theme-v18";var s=localStorage.getItem(k);var d=s==="dark"?true:s==="system"?window.matchMedia("(prefers-color-scheme: dark)").matches:false;var r=document.documentElement;r.classList.toggle("dark",d);r.dataset.theme=d?"dark":"light";r.style.colorScheme=d?"dark":"light";var m=document.querySelector('meta[name="theme-color"]');if(m){m.setAttribute("content",d?"#0a0a0a":"#f3f3f6");}}catch(e){}})();`;

// Aplica animaciones, perfil de rendimiento y estilo de cristal antes del
// primer pintado para evitar destellos al cargar.
const INTERFACE_SCRIPT = `(function(){try{
  var p=JSON.parse(localStorage.getItem("academic-autopilot-preferences")||"{}")||{};
  var r=document.documentElement;
  var a=p.animationLevel,f=p.performanceProfile,s=p.interfaceStyle,w=p.wallpaperPreset;
  r.dataset.animations=a==="reduced"?"reduced":a==="ultra"||a==="fluid"?"ultra":"standard";
  r.dataset.performanceSelected=f==="efficiency"||f==="quality"||f==="balanced"?f:"auto";
  var low=(navigator.deviceMemory>0&&navigator.deviceMemory<=4)||(navigator.hardwareConcurrency>0&&navigator.hardwareConcurrency<=4);
  r.dataset.lowResources=low?"true":"false";
  r.dataset.performance=f==="efficiency"||(r.dataset.performanceSelected==="auto"&&(r.dataset.animations==="reduced"||matchMedia("(prefers-reduced-motion: reduce)").matches))?"efficiency":"quality";
  r.dataset.density=p.density==="essential"?"essential":"detailed";
  r.dataset.gradients=p.gradients===true?"on":"off";
  r.dataset.typography=p.typography==="system"||p.typography==="serif"||p.typography==="freesans"?p.typography:"default";
  if(typeof p.textScale==="number"&&p.textScale>=90&&p.textScale<=125)r.style.setProperty("--user-text-scale",p.textScale+"%");
  if(typeof p.sidebarScale==="number"&&p.sidebarScale>=80&&p.sidebarScale<=140)r.style.setProperty("--user-sidebar-scale",String(Math.round(p.sidebarScale/5)*.05));
  if(typeof p.sidebarTextScale==="number"&&p.sidebarTextScale>=80&&p.sidebarTextScale<=150)r.style.setProperty("--user-sidebar-text-scale",String(Math.round(p.sidebarTextScale/5)*.05));
  if(typeof p.animationSpeed==="number"&&p.animationSpeed>=50&&p.animationSpeed<=150)r.style.setProperty("--user-motion-scale",String(100/(Math.round(p.animationSpeed/25)*25)));
  if(typeof p.crystalIntensity==="number"&&p.crystalIntensity>=0&&p.crystalIntensity<=100)r.style.setProperty("--user-crystal-scale",String(Math.round(p.crystalIntensity/5)*.05));
  r.dataset.interfaceStyle=s==="solid"||s==="wallpaper"?s:"glass";
  r.dataset.wallpaperPreset=w==="forest"||w==="dusk"||w==="aurora"?w:"coast";
  r.dataset.glass=r.dataset.interfaceStyle==="glass"&&p.glassStyle==="pure"?"pure":"standard";
}catch(e){}})();`;

// Captura el aviso de instalación en cuanto llega. Si se espera a que React
// hidrate, algunos navegadores pueden emitirlo antes y perder la oportunidad
// de mostrar el instalador nativo.
const INSTALL_SCRIPT = `(function(){try{window.__autopilotInstallPrompt=null;window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__autopilotInstallPrompt=e;try{window.dispatchEvent(new Event("autopilot-install-ready"));}catch(_){}});}catch(e){}})();`;

// Recuperación única si falla algún CSS de Next.js antes o después de hidratar
// React (Next eleva los <link rel="stylesheet"> al inicio de <head>, por lo que
// también comprobamos los estilos ya presentes en el evento "load").
const CSS_RECOVERY_SCRIPT = `(function(){try{var k="autopilot:css-reload";function r(){if(navigator.onLine===false)return;try{if(sessionStorage.getItem(k)==="1")return;sessionStorage.setItem(k,"1");}catch(_){return;}location.reload();}function c(el){if(!el||el.tagName!=="LINK")return false;var rel=(el.getAttribute("rel")||el.rel||"").toLowerCase();var href=el.getAttribute("href")||el.href||"";return rel==="stylesheet"&&href.indexOf("/_next/static/css/")!==-1;}window.addEventListener("error",function(e){if(c(e.target))r();},true);window.addEventListener("load",function(){var ls=document.querySelectorAll('link[rel="stylesheet"]');for(var i=0;i<ls.length;i++){var el=ls[i];if(!c(el))continue;if(!el.sheet){r();return;}try{if(el.sheet.cssRules.length===0){r();return;}}catch(_){}}},{once:true});}catch(_){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#f3f3f6" />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INTERFACE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INSTALL_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: CSS_RECOVERY_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-transparent">
        <BootSplash />
        <WallpaperBackdrop />
        <PwaRegister />
        <ThemeProvider>
          <PreferencesProvider>
            <AuthProvider>
              <FocusTimerProvider>
                <RealtimeProvider>
                  <AppShell>{children}</AppShell>
                  <AppChrome />
                </RealtimeProvider>
              </FocusTimerProvider>
            </AuthProvider>
          </PreferencesProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
