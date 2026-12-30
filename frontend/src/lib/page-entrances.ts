/** Una entrada por vista. Las rutas que solo redirigen no animan el salto intermedio. */
export const entrances = {
  "/":              { from: "translateY(12px)", origin: "top", ms: 350 },
  "/planner":       { from: "translateX(26px)", origin: "left", ms: 387.5 },
  "/calendar":      { from: "scaleX(.96)", origin: "center", ms: 375 },
  "/schedule":      { from: "translateY(-16px) scaleY(.975)", origin: "top", ms: 375 },
  "/academics":     { from: "scaleY(.965)", origin: "top", ms: 425 },
  "/classes":       { from: "translate(-14px, 12px)", origin: "left top", ms: 362.5 },
  "/classes/[id]":  { from: "translateX(20px) scale(.98)", origin: "right top", ms: 400 },
  "/chat":          { from: "translateY(22px) scale(.99)", origin: "bottom", ms: 337.5 },
  "/review":        { from: "perspective(1000px) rotateX(-4deg)", origin: "top", ms: 437.5 },
  "/notebooks":     { from: "perspective(1200px) rotateY(-3deg)", origin: "left", ms: 450 },
  "/documents":     { from: "translate(-12px, -10px) scale(.99)", origin: "left top", ms: 362.5 },
  "/files":         { from: "translateY(-18px)", origin: "top", ms: 325 },
  "/office":        { from: "scale(.965)", origin: "left top", ms: 400 },
  "/office/[id]":   { from: "translateY(16px) scaleX(.985)", origin: "top", ms: 387.5 },
  "/library":       { from: "translateX(-22px)", origin: "left", ms: 400 },
  "/library/[id]":  { from: "scale(1.025)", origin: "top", ms: 400 },
  "/focus":         { from: "scale(.955)", origin: "center", ms: 525 },
  "/settings":      { from: "translateX(14px) scaleX(.975)", origin: "right", ms: 337.5 },
  "/localsend":     { from: "translate(18px, -10px)", origin: "right top", ms: 375 },
  "/surveys":       { from: "translate(14px, 14px) scale(.985)", origin: "center", ms: 425 },
  "/admin":         { from: "scaleX(.975)", origin: "left", ms: 325 },
  "/login":         { from: "translateY(10px) scale(.97)", origin: "center", ms: 500 },
};

export function entranceFor(path: string) {
  const page = path.replace(/^\/(classes|library|office)\/[^/]+$/, "/$1/[id]");
  return Object.prototype.hasOwnProperty.call(entrances, page)
    ? entrances[page as keyof typeof entrances]
    : undefined;
}
