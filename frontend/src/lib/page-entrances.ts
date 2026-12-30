/** Una entrada por vista. Las rutas que solo redirigen no animan el salto intermedio. */
export const entrances = {
  "/":              { from: "translateY(12px)", origin: "top", ms: 280 },
  "/planner":       { from: "translateX(26px)", origin: "left", ms: 310 },
  "/calendar":      { from: "scaleX(.96)", origin: "center", ms: 300 },
  "/schedule":      { from: "translateY(-16px) scaleY(.975)", origin: "top", ms: 300 },
  "/academics":     { from: "scaleY(.965)", origin: "top", ms: 340 },
  "/classes":       { from: "translate(-14px, 12px)", origin: "left top", ms: 290 },
  "/classes/[id]":  { from: "translateX(20px) scale(.98)", origin: "right top", ms: 320 },
  "/chat":          { from: "translateY(22px) scale(.99)", origin: "bottom", ms: 270 },
  "/review":        { from: "perspective(1000px) rotateX(-4deg)", origin: "top", ms: 350 },
  "/notebooks":     { from: "perspective(1200px) rotateY(-3deg)", origin: "left", ms: 360 },
  "/documents":     { from: "translate(-12px, -10px) scale(.99)", origin: "left top", ms: 290 },
  "/files":         { from: "translateY(-18px)", origin: "top", ms: 260 },
  "/office":        { from: "scale(.965)", origin: "left top", ms: 320 },
  "/office/[id]":   { from: "translateY(16px) scaleX(.985)", origin: "top", ms: 310 },
  "/library":       { from: "translateX(-22px)", origin: "left", ms: 320 },
  "/library/[id]":  { from: "scale(1.025)", origin: "top", ms: 320 },
  "/focus":         { from: "scale(.955)", origin: "center", ms: 420 },
  "/settings":      { from: "translateX(14px) scaleX(.975)", origin: "right", ms: 270 },
  "/localsend":     { from: "translate(18px, -10px)", origin: "right top", ms: 300 },
  "/surveys":       { from: "translate(14px, 14px) scale(.985)", origin: "center", ms: 340 },
  "/admin":         { from: "scaleX(.975)", origin: "left", ms: 260 },
  "/login":         { from: "translateY(10px) scale(.97)", origin: "center", ms: 400 },
};

export function entranceFor(path: string) {
  const page = path.replace(/^\/(classes|library|office)\/[^/]+$/, "/$1/[id]");
  return Object.prototype.hasOwnProperty.call(entrances, page)
    ? entrances[page as keyof typeof entrances]
    : undefined;
}
