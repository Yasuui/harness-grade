import { ImageResponse } from "next/og";

export const alt = "harness-grade: what do your agents actually read?";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", background: "#08090a", color: "#f1f3f5", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72 }}>
        <div style={{ fontSize: 34, color: "#9ba3ab" }}>harness-grade</div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div style={{ fontSize: 100, lineHeight: 1, letterSpacing: -4, maxWidth: 760 }}>What do your agents actually read?</div>
          <svg width="230" height="206" viewBox="0 0 168 150"><path d="M118 14C74 1 21 22 12 66s36 74 84 70 70-46 59-83S98 6 58 20" fill="none" stroke="#ff6455" strokeWidth="4" strokeLinecap="round" /><path d="M58 104L84 44L110 104M68 84H100" fill="none" stroke="#f1f3f5" strokeWidth="10" /></svg>
        </div>
      </div>
    ),
    size,
  );
}
