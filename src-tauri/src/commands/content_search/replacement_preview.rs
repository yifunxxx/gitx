use regex::Regex;
use std::collections::HashMap;

pub(super) const PREVIEW_CHARS: usize = 240;

enum Part {
    Literal(String),
    Capture(usize),
}

/// Parse once per page with the same interpolation syntax as the actual write.
/// Keep references unexpanded: a short template may repeat large captures many
/// times, although the UI only needs the beginning of the resulting text.
pub(super) struct ReplacementPreview(Vec<Part>);

impl ReplacementPreview {
    pub(super) fn new(template: &str, regex: Option<&Regex>) -> Self {
        let Some(regex) = regex else {
            return Self(vec![Part::Literal(prefix(template))]);
        };
        let names: HashMap<_, _> = regex
            .capture_names()
            .enumerate()
            .filter_map(|(i, name)| name.map(|name| (name, i)))
            .collect();
        let mut parts = vec![];
        let mut literal = String::new();
        regex_automata::util::interpolate::string(
            template,
            |index, literal| {
                // The library has accumulated the literal before this capture.
                // Save it, then record the reference instead of expanding it.
                if !literal.is_empty() {
                    parts.push(Part::Literal(prefix(literal)));
                    literal.clear();
                }
                if index < regex.captures_len() {
                    parts.push(Part::Capture(index));
                }
            },
            |name| names.get(name).copied(),
            &mut literal,
        );
        if !literal.is_empty() {
            parts.push(Part::Literal(prefix(&literal)));
        }
        Self(parts)
    }

    pub(super) fn expand(&self, captures: &[String]) -> String {
        let mut text = String::new();
        let mut remaining = PREVIEW_CHARS;
        for part in &self.0 {
            let value = match part {
                Part::Literal(value) => value.as_str(),
                Part::Capture(index) => captures.get(*index).map_or("", String::as_str),
            };
            for ch in value.chars().take(remaining) {
                text.push(ch);
                remaining -= 1;
            }
            if remaining == 0 {
                break;
            }
        }
        text
    }
}

fn prefix(value: &str) -> String {
    value.chars().take(PREVIEW_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_preview_keeps_dollars_and_unicode_at_the_character_boundary() {
        let template = format!("{}😀$1${{name}}", "文".repeat(239));
        assert_eq!(
            ReplacementPreview::new(&template, None).expand(&[]),
            format!("{}😀", "文".repeat(239))
        );
        assert_eq!(ReplacementPreview::new("$1$$", None).expand(&[]), "$1$$");
        assert_eq!(ReplacementPreview::new("", None).expand(&[]), "");
    }

    #[test]
    fn preview_matches_full_engine_expansion_across_capture_and_dollar_syntax() {
        let regex = Regex::new(r"(?P<字>文+)(?P<optional>x)?(😀)?").unwrap();
        let atoms = [
            "",
            "$",
            "$$",
            "$$$1",
            "$0",
            "$1",
            "${1}tail",
            "$1tail",
            "${字}",
            "$optional",
            "$3",
            "$99",
            "$missing",
            "${}",
            "${unclosed",
            "${+1}",
            "$999999999999999999999999999999999999",
            "😀尾",
            "\n",
        ];
        for source in ["文".into(), "文x😀".into(), "文".repeat(500)] {
            let captures = regex.captures(&source).unwrap();
            let stored = captures
                .iter()
                .map(|m| m.map_or_else(String::new, |m| prefix(m.as_str())))
                .collect::<Vec<_>>();
            for a in atoms {
                for b in atoms {
                    let template = format!("{a}{b}");
                    let mut expected = String::new();
                    captures.expand(&template, &mut expected);
                    assert_eq!(
                        ReplacementPreview::new(&template, Some(&regex)).expand(&stored),
                        prefix(&expected),
                        "template {template:?}, source length {}",
                        source.len()
                    );
                }
            }
        }
    }

    #[test]
    fn repeated_large_captures_only_render_the_visible_prefix() {
        let regex = Regex::new(r"(?P<text>文+)(x)?").unwrap();
        let stored = vec!["文".repeat(240), "文".repeat(240), String::new()];
        let template = format!("{}😀{}", "$2".repeat(2_000), "${text}".repeat(20_000));
        assert_eq!(
            ReplacementPreview::new(&template, Some(&regex)).expand(&stored),
            format!("😀{}", "文".repeat(239))
        );
    }
}
