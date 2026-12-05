import { ImageResponse } from "next/og";

export const alt = "CGSO-RAG — Retrieve only when it matters";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// The preview card for shared links: brand, promise, and the signature confidence gate.
export default function OpenGraphImage() {
  const bands = [
    { label: "Regenerate", color: "#FF8B7E", width: 35 },
    { label: "Verify", color: "#F0B259", width: 20 },
    { label: "Re-retrieve", color: "#8AB4FF", width: 25 },
    { label: "Accept", color: "#5FD0A0", width: 20 },
  ];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#14213D",
          color: "#F4EDE0",
          padding: "72px 80px",
          fontFamily: "serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 18,
              background: "#FF6B5B",
              color: "#14213D",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 28,
              fontWeight: 700,
            }}
          >
            CG
          </div>
          <div style={{ fontSize: 36, fontWeight: 700 }}>CGSO-RAG</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05 }}>Retrieve only</div>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05, color: "#FF6B5B" }}>when it matters.</div>
          <div style={{ marginTop: 24, fontSize: 28, color: "rgba(244,237,224,0.7)", fontFamily: "sans-serif" }}>
            Confidence-gated RAG that scores its own answers and picks the recovery path.
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", height: 16, borderRadius: 999, overflow: "hidden" }}>
            {bands.map((band) => (
              <div key={band.label} style={{ width: `${band.width}%`, background: band.color }} />
            ))}
          </div>
          <div style={{ display: "flex", fontSize: 22, fontFamily: "sans-serif", color: "rgba(244,237,224,0.7)" }}>
            {bands.map((band) => (
              <div key={band.label} style={{ width: `${band.width}%` }}>
                {band.label}
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    size,
  );
}
