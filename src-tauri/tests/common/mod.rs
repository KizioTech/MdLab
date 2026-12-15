/// Normalizes line endings so fixtures and goldens compare identically on all platforms.
///
/// Rendered HTML is otherwise compared byte-for-byte: `mdlab-render` makes
/// attribute order deterministic itself.
pub fn normalize_newlines(value: &str) -> String {
    value.replace("\r\n", "\n")
}
