/** Builds an element. Text always goes in as text, never as HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat(2).filter((child) => child != null && child !== false));
  return node;
}

const PATHS = {
  camera: "M3 7.5A1.5 1.5 0 0 1 4.5 6h9A1.5 1.5 0 0 1 15 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 16.5zM15 11l6-3.5v9L15 13",
  microphone: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21",
  timer: "M12 7a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM12 10.5V14l2.5 1.5M9.5 3h5",
  play: "M8 5.5v13l10.5-6.5z", pause: "M8 5.5v13M16 5.5v13", close: "M6 6l12 12M18 6L6 18", back: "M10 6l-6 6 6 6M4 12h16",
  remove: "M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13", video: "M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14", image: "M4 5h16v14H4zM4 15.5l4.5-4 4 3.5 2.5-2 5 4",
};
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", PATHS[name]);
  if (name === "play") path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}

export const button = (label, props = {}, name = null) => el("button", { type: "button", ...props }, name && icon(name), label);
export const iconButton = (label, name, props = {}) => el("button", { type: "button", className: "icon", title: label, ariaLabel: label, ...props }, icon(name));

export function clock(seconds, exact = false) {
  const all = Math.max(0, exact ? Math.floor(seconds * 10) / 10 : Math.floor(seconds));
  const hours = Math.floor(all / 3600);
  const minutes = Math.floor((all % 3600) / 60);
  const rest = exact ? (all % 60).toFixed(1).padStart(4, "0") : String(all % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
