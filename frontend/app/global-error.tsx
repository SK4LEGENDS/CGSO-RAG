"use client";

// Last-resort screen when the root layout itself fails. It replaces the whole document,
// so it cannot rely on the app's fonts, providers or stylesheet.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          background: "#f4ede0",
          color: "#14213d",
          fontFamily: "system-ui, sans-serif",
          textAlign: "center",
          padding: 24,
        }}
      >
        <div>
          <h1 style={{ fontSize: 28, margin: 0 }}>CGSO-RAG could not load</h1>
          <p style={{ opacity: 0.7, maxWidth: 420 }}>Something failed before the page could start. Reloading usually fixes it.</p>
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: 16,
              border: 0,
              borderRadius: 999,
              padding: "10px 20px",
              background: "#ff6b5b",
              color: "#14213d",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
