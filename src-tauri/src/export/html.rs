use crate::render::math::escape_html;

const STANDALONE_BASE_CSS: &str = r#"
:root {
  color-scheme: light;
  --bg: #ffffff;
  --surface: #f8fafc;
  --border: #e2e8f0;
  --text: #0f172a;
  --muted: #475569;
  --accent: #2563eb;
  --code-bg: #f1f5f9;
  --h1: #1d4ed8;
  --h2: #0369a1;
  --h3: #0f766e;
  --h4: #4338ca;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 36px 24px 64px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.7;
}
.markdown-body {
  max-width: 820px;
  margin: 0 auto;
}
.markdown-body h1 { color: var(--h1); border-bottom: 1px solid var(--border); padding-bottom: 0.3em; }
.markdown-body h2 { color: var(--h2); border-bottom: 1px solid var(--border); padding-bottom: 0.22em; }
.markdown-body h3 { color: var(--h3); }
.markdown-body h4, .markdown-body h5, .markdown-body h6 { color: var(--h4); }
.markdown-body a { color: var(--accent); }
.markdown-body code {
  font-family: "Cascadia Code", "Fira Code", Consolas, monospace;
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 0.15em 0.4em;
  border-radius: 4px;
}
.markdown-body pre, .code-block-shell {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
  margin: 1em 0;
}
.markdown-body pre { padding: 14px 16px; }
.code-block-header {
  display: flex;
  justify-content: space-between;
  padding: 5px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--muted);
}
.code-copy-btn { display: none; }
.code-block-shell pre { border: none; margin: 0; background: transparent; }
.markdown-body pre code { background: transparent; padding: 0; }
.markdown-body table { border-collapse: collapse; width: 100%; margin: 1.1em 0; }
.markdown-body th, .markdown-body td { border: 1px solid var(--border); padding: 8px 12px; }
.markdown-body th { background: var(--surface); }
.markdown-body blockquote {
  margin: 1em 0;
  padding: 0.4em 1em;
  border-left: 4px solid var(--accent);
  background: rgba(37, 99, 235, 0.08);
}
.mdlab-frontmatter {
  margin: 0 0 1.5em;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}
.fm-header { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; }
.fm-grid { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; font-size: 13px; }
.fm-key { font-weight: 600; color: var(--muted); }
.fm-val { margin: 0; }
.fm-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.fm-tag { font-size: 11px; padding: 1px 8px; border-radius: 999px; background: rgba(37,99,235,0.1); color: var(--accent); }
.callout {
  margin: 1em 0;
  padding: 10px 14px;
  border-radius: 8px;
  border-left: 4px solid var(--accent);
  background: rgba(37, 99, 235, 0.08);
}
.callout-title { font-size: 12px; font-weight: 700; text-transform: uppercase; margin-bottom: 4px; }
.callout-warning { border-left-color: #d97706; background: rgba(217,119,6,0.1); }
.callout-caution { border-left-color: #dc2626; background: rgba(220,38,38,0.1); }
.callout-tip { border-left-color: #059669; background: rgba(5,150,105,0.1); }
.callout-important { border-left-color: #7c3aed; background: rgba(124,58,237,0.1); }
.mdlab-math-display { display: block; text-align: center; margin: 1em 0; }
.katex-html { display: none; }
.mdlab-tex-svg svg, .mdlab-mermaid svg, .markdown-body img { max-width: 100%; height: auto; }
@media print {
  body { padding: 0; font-size: 11pt; }
  .markdown-body { max-width: none; }
  pre, blockquote, .callout, .mdlab-mermaid { break-inside: avoid; }
}
"#;

/// Builds a self-contained standalone HTML5 document with inlined styles and math support.
pub fn build_standalone_html(title: &str, body_html: &str, extra_css: Option<&str>) -> String {
    let safe_title = escape_html(title);
    let custom_css = extra_css.unwrap_or("");
    format!(
        "<!doctype html>\n\
         <html lang=\"en\">\n\
         <head>\n\
           <meta charset=\"utf-8\">\n\
           <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\
           <title>{safe_title}</title>\n\
           <style>\n{STANDALONE_BASE_CSS}\n{custom_css}\n</style>\n\
         </head>\n\
         <body>\n\
           <article class=\"markdown-body\">\n{body_html}\n</article>\n\
         </body>\n\
         </html>\n"
    )
}
