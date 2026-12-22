export const REPORT_STYLES = `
    :root { --bg: #f4f6f1; --raised: #fbfcf9; --text: #18201b; --muted: #55615a; --line: rgba(24, 32, 27, 0.12); --accent: #047452; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #131614; --raised: #191d1a; --text: #e6ebe4; --muted: #a0aaa2; --line: rgba(230, 235, 228, 0.12); --accent: #34c08d; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 15px/24px system-ui, -apple-system, "Segoe UI", sans-serif; }
    main { max-width: 1040px; margin: 0 auto; padding: 48px 24px 96px; }
    h1 { margin: 0; font-size: 32px; line-height: 40px; font-weight: 500; letter-spacing: -0.02em; }
    h2 { margin: 48px 0 12px; font-size: 20px; line-height: 28px; font-weight: 500; }
    h3 { margin: 24px 0 8px; font-size: 16px; line-height: 24px; font-weight: 500; }
    small { display: block; color: var(--muted); font-size: 13px; line-height: 20px; }
    p { margin: 8px 0 0; color: var(--muted); }
    nav ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 0 32px; margin: 32px 0 0; padding: 0; list-style: none; }
    nav a { display: flex; justify-content: space-between; padding: 8px 0; border-top: 1px solid var(--line); color: inherit; text-decoration: none; font-variant-numeric: tabular-nums; }
    nav a:hover { color: var(--accent); }
    a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; }
    th { color: var(--muted); font-weight: 400; text-align: left; }
    th, td { padding: 8px 16px 8px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; vertical-align: top; }
    th:nth-child(3), td:nth-child(3) { width: 64px; padding-right: 0; text-align: right; font-variant-numeric: tabular-nums; }
    code { font: 13px/24px ui-monospace, SFMono-Regular, Menlo, monospace; }
  `;
