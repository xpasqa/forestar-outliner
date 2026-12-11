const PATHS: Record<string, string> = {
  chevron: "M6 4l4 4-4 4",
  check: "M3.5 8.5l3 3 6-7",
  x: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  sparkle: "M8 1.5l1.4 4.1 4.1 1.4-4.1 1.4L8 12.5 6.6 8.4 2.5 7l4.1-1.4L8 1.5zM13 11l.6 1.4 1.4.6-1.4.6L13 15l-.6-1.4-1.4-.6 1.4-.6L13 11z",
  calendar: "M3 4.5h10v9H3zM3 7h10M5.5 2.5v3M10.5 2.5v3",
  flag: "M4 14V2.5M4 3h7.5l-1.5 2.5L11.5 8H4",
  home: "M2.5 7.5L8 3l5.5 4.5M4 6.5V13h8V6.5",
  sun: "M8 5a3 3 0 100 6 3 3 0 000-6zM8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1",
  alert: "M8 2l6.5 11.5h-13L8 2zM8 6.5v3M8 11.5v.5",
  list: "M6 4h8M6 8h8M6 12h8M2.5 4h.5M2.5 8h.5M2.5 12h.5",
  eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 100 4 2 2 0 000-4z",
  eyeOff: "M2 2l12 12M6.5 4C7 3.7 7.5 3.5 8 3.5c4 0 6.5 4.5 6.5 4.5s-.6 1.1-1.7 2.3M4.2 5.2C2.5 6.4 1.5 8 1.5 8S4 12.5 8 12.5c1 0 1.9-.3 2.7-.7",
  section: "M2.5 3.5h11M2.5 8h11M2.5 12.5h7",
  compass: "M8 1.5a6.5 6.5 0 110 13 6.5 6.5 0 010-13zM10.5 5.5L9 9l-3.5 1.5L7 7l3.5-1.5z",
  split: "M3 3h4v4H3zM9 9h4v4H9zM5 7v4h4",
  board: "M2.5 3h3.5v10H2.5zM6.5 3H10v6H6.5zM10.5 3H14v8h-3.5z",
  gear: "M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1",
  panel: "M2.5 3.5h11v9h-11zM6.5 3.5v9",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  zoom: "M2.5 13.5l4-4M9.5 2.5h4v4M13.5 2.5L8.5 7.5M6 13.5H2.5V10",
  copy: "M5.5 5.5h8v8h-8zM2.5 10.5v-8h8",
  clipboard: "M5.5 3h-2v10.5h9V3h-2M5.5 2h5v2h-5z",
  trash: "M2.5 4.5h11M6.5 4.5V2.5h3v2M4 4.5l.7 9h6.6l.7-9M6.8 7v4M9.2 7v4",
  menu: "M2.5 4h11M2.5 8h11M2.5 12h11",
  plus: "M8 3v10M3 8h10",
  search:"M7 2.5a4.5 4.5 0 110 9 4.5 4.5 0 010-9zM10.5 10.5L14 14",
};

export function Icon({ name, size = 16 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
