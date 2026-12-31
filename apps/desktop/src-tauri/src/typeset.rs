mod engine;
mod resources;
pub mod setup;
use crate::Result;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{ImageDecoder, ImageFormat, ImageReader, Limits};
use setup::Setup;
use std::{
    collections::HashSet,
    env, fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::ipc::Response;

const PREAMBLE: &str = include_str!("templates/ieee.tex");
const CJK: &str = include_str!("templates/cjk.tex");
const TEMPLATES: &[(&str, &str, &str)] = &[
    ("ieee", PREAMBLE, "IEEEtran"),
    (
        "ieee-journal",
        include_str!("templates/ieee-journal.tex"),
        "IEEEtran",
    ),
    (
        "elsevier",
        include_str!("templates/elsevier.tex"),
        "elsarticle-num",
    ),
    (
        "elsevier-5p",
        include_str!("templates/elsevier-5p.tex"),
        "elsarticle-num",
    ),
    ("lncs", include_str!("templates/lncs.tex"), "splncs04"),
    (
        "acm",
        include_str!("templates/acm.tex"),
        "ACM-Reference-Format",
    ),
    ("plain", include_str!("templates/plain.tex"), ""),
    ("review", include_str!("templates/review.tex"), ""),
];
const MAX_PDF: usize = 32 * 1024 * 1024;
const MAX_IMAGES: usize = 24;
const MAX_IMAGE_BYTES: usize = 4 * 1024 * 1024;
const MAX_ALL_IMAGES: usize = 16 * 1024 * 1024;
const INVALID: &str = "仅支持由内置论文模板生成的稿件";
static COMPILING: Mutex<()> = Mutex::new(());

// Never accept a path or extension from IPC. Validate the actual raster before
// passing the original bytes to Tectonic, without recompressing JPEG figures.
pub fn decode_images(encoded: &[String]) -> Result<Vec<(String, Vec<u8>)>> {
    const INVALID_IMAGE: &str = "插图必须是完整的 PNG 或 JPEG 图片";
    const IMAGE_LIMIT: &str = "每张插图最多 4 MB，所有插图合计最多 16 MB";
    const PIXEL_LIMIT: &str = "插图边长不能超过 8192 像素，单张最多 1600 万像素";
    if encoded.len() > MAX_IMAGES {
        return Err("每篇论文最多支持 24 张插图".into());
    }
    let mut total = 0;
    let mut images = Vec::with_capacity(encoded.len());
    for (i, src) in encoded.iter().enumerate() {
        if src.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
            return Err(IMAGE_LIMIT.into());
        }
        let bytes = STANDARD.decode(src).map_err(|_| INVALID_IMAGE)?;
        total += bytes.len();
        if bytes.len() > MAX_IMAGE_BYTES || total > MAX_ALL_IMAGES {
            return Err(IMAGE_LIMIT.into());
        }
        let format = image::guess_format(&bytes).map_err(|_| INVALID_IMAGE)?;
        let ext = match format {
            ImageFormat::Png if bytes.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82") => "png",
            ImageFormat::Jpeg if bytes.ends_with(b"\xff\xd9") => "jpg",
            _ => return Err(INVALID_IMAGE.into()),
        };
        let mut limits = Limits::default();
        limits.max_image_width = Some(8192);
        limits.max_image_height = Some(8192);
        limits.max_alloc = Some(128 * 1024 * 1024);
        let mut reader = ImageReader::with_format(Cursor::new(&bytes), format);
        reader.limits(limits);
        let decoder = reader.into_decoder().map_err(|err| match err {
            image::ImageError::Limits(_) => PIXEL_LIMIT,
            _ => INVALID_IMAGE,
        })?;
        let (width, height) = decoder.dimensions();
        if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 16_000_000 {
            return Err(PIXEL_LIMIT.into());
        }
        image::DynamicImage::from_decoder(decoder).map_err(|_| INVALID_IMAGE)?;
        images.push((format!("pm-image-{}.{ext}", i + 1), bytes));
    }
    Ok(images)
}

// Keep the IPC surface narrower than a general TeX interpreter. Only the
// built-in preambles can load packages. Filenames are always application-defined.
fn split_source<'a>(
    tex: &'a str,
    images: &[(String, Vec<u8>)],
) -> Result<(String, Option<&'a str>)> {
    if tex.len() > 1024 * 1024 {
        return Err("稿件超过本地排版的 1 MB 上限，请导出源码".into());
    }
    if tex.contains("^^")
        || tex
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
    {
        return Err(INVALID.into());
    }
    let (rest, bst) = TEMPLATES
        .iter()
        .find_map(|&(_, header, bst)| tex.strip_prefix(header).map(|tail| (tail, bst)))
        .ok_or(INVALID)?;
    let fonts = if bst == "ACM-Reference-Format" {
        include_str!("templates/acm-cjk.tex")
    } else {
        CJK
    };
    let rest = rest.strip_prefix(fonts).unwrap_or(rest);
    let (rest, layout) = layout_overrides(rest)?;
    let header = format!("{}{}", &tex[..tex.len() - rest.len()], layout);
    // Extract the embedded data before compiling. Rewriting a filecontents*
    // block at every TeX pass otherwise triggers unnecessary extra reruns.
    let (body, bib) = if let Some(contents) = rest
        .trim_start()
        .strip_prefix(r"\begin{filecontents*}{references.bib}")
    {
        let (bib, rest) = contents.split_once(r"\end{filecontents*}").ok_or(INVALID)?;
        let is_entry = |line: &str| {
            let first = line.lines().next().unwrap_or("");
            let Some((kind, number)) = first.strip_suffix(',').and_then(|s| s.split_once("{pm"))
            else {
                return false;
            };
            matches!(
                kind,
                "@misc"
                    | "@article"
                    | "@inproceedings"
                    | "@book"
                    | "@incollection"
                    | "@phdthesis"
                    | "@techreport"
            ) && !number.is_empty()
                && number.bytes().all(|c| c.is_ascii_digit())
        };
        if bst.is_empty()
            || !is_entry(bib.trim_start())
            || bib
                .lines()
                .any(|s| s.trim_start().starts_with('@') && !is_entry(s))
        {
            return Err(INVALID.into());
        }
        validate_commands(bib, true, bst, &[])?;
        (rest.trim(), Some(bib))
    } else {
        (rest.trim(), None)
    };
    let content = body.strip_suffix(r"\end{document}").ok_or(INVALID)?;
    let valid_title = if bst == "elsarticle-num" {
        content.starts_with("\\begin{document}\n\\begin{frontmatter}\n\\title{")
            && content.contains(r"\end{frontmatter}")
    } else {
        content.starts_with(r"\title{") && content.contains(r"\begin{document}")
    };
    if !valid_title
        || bib.is_some() != content.contains(r"\bibliographystyle{")
        || bib.is_some() != content.contains(r"\bibliography{")
    {
        return Err(INVALID.into());
    }
    validate_commands(content, false, bst, images)?;
    Ok((format!("{header}{body}\n"), bib))
}

// Optional user layout overrides emitted before \begin{document}: a strict,
// bounded subset of spacing commands. Returns the text after the block and the
// normalised block to prepend to the header.
fn layout_overrides(mut text: &str) -> Result<(&str, String)> {
    let mut lines = Vec::new();
    for _ in 0..3 {
        let rest = text.trim_start_matches(['\r', '\n']);
        if let Some(args) = rest.strip_prefix(r"\linespread{") {
            let (value, tail) = args.split_once('}').ok_or(INVALID)?;
            let number = bounded_number(value, 1.0, 3.0)?;
            lines.push(format!("\\linespread{{{}}}", number));
            text = tail;
        } else if let Some(args) = rest.strip_prefix(r"\setlength{\parindent}{") {
            let (value, tail) = args.split_once('}').ok_or(INVALID)?;
            let number = bounded_number(value, 0.0, 48.0)?;
            lines.push(format!("\\setlength{{\\parindent}}{{{}pt}}", number));
            text = tail;
        } else if let Some(args) = rest.strip_prefix(r"\setlength{\parskip}{") {
            let (value, tail) = args.split_once('}').ok_or(INVALID)?;
            let number = bounded_number(value, 0.0, 36.0)?;
            lines.push(format!("\\setlength{{\\parskip}}{{{}pt}}", number));
            text = tail;
        } else {
            break;
        }
    }
    if lines.is_empty() {
        return Ok((text, String::new()));
    }
    Ok((text, format!("{}\n", lines.join("\n"))))
}

fn bounded_number(value: &str, min: f64, max: f64) -> Result<String> {
    let weight = value.strip_suffix("pt").unwrap_or(value);
    let number: f64 = weight.parse().map_err(|_| INVALID)?;
    if !number.is_finite() || number < min || number > max || weight.len() > 6 {
        return Err(INVALID.into());
    }
    Ok(format!("{:.2}", number))
}

fn validate_commands(
    mut text: &str,
    bib: bool,
    bst: &str,
    mut images: &[(String, Vec<u8>)],
) -> Result<()> {
    // Resolve at the end so text may refer to a figure that follows it.
    let mut labels = HashSet::new();
    let mut references = HashSet::new();
    while let Some((plain, rest)) = text.split_once('\\') {
        if plain.contains('%') {
            return Err(INVALID.into());
        }
        let size = rest
            .bytes()
            .take_while(u8::is_ascii_alphabetic)
            .count()
            .max(1);
        let (name, args) = rest.split_at_checked(size).ok_or(INVALID)?;
        text = match name {
            "%" | "#" | "&" | "$" | "_" | "{" | "}" | "textbackslash" | "textasciitilde"
            | "textasciicircum" | "textless" | "textgreater" | "L" | "l" | "O" | "o" | "ss"
            | "ae" | "AE" | "aa" | "AA" | "oe" | "OE" | "\"" | "'" | "`" | "c" | "v" | "k"
            | "u" | "r" | "H" | "~" | "^" | "." => args,
            _ if bib => return Err(INVALID.into()),
            "(" => formula(args, r"\)")?,
            "ref" => {
                let (key, tail) = reference_key(args)?;
                references.insert(key);
                tail
            }
            "title" | "author" | "maketitle" | "section" | "subsection" | "subsubsection"
            | "paragraph" | "subparagraph" | "textbf" | "textit" | "newline" => args,
            "IEEEauthorblockN" | "IEEEauthorblockA" | "thanks" if bst == "IEEEtran" => args,
            "address" | "sep" if bst == "elsarticle-num" => args,
            "institute" | "and" if bst == "splncs04" => args,
            "keywords" if matches!(bst, "splncs04" | "ACM-Reference-Format") => args,
            "affiliation" | "institution" | "country" if bst == "ACM-Reference-Format" => args,
            "pmaffiliation" | "pmchineselabels" | "pmreference" | "textsuperscript"
            | "allowbreak"
                if bst.is_empty() =>
            {
                args
            }
            "begin" | "end" => {
                let (environment, tail) = args
                    .strip_prefix('{')
                    .and_then(|r| r.split_once('}'))
                    .ok_or(INVALID)?;
                match environment {
                    "document" if name == "begin" => tail,
                    "abstract" => tail,
                    "equation" if name == "begin" => {
                        let tail = optional_label(tail, "pmeq-", &mut labels)?;
                        formula(tail, r"\end{equation}")?
                    }
                    "figure" if name == "begin" => {
                        let ((filename, _), remaining) = images.split_first().ok_or(INVALID)?;
                        images = remaining;
                        figure(tail, filename, &mut labels)?
                    }
                    "table" if name == "begin" => table(tail, &mut labels)?,
                    "IEEEkeywords" if bst == "IEEEtran" => tail,
                    "frontmatter" | "keyword" if bst == "elsarticle-num" => tail,
                    _ => return Err(INVALID.into()),
                }
            }
            "bibliographystyle" if !bst.is_empty() => args
                .strip_prefix('{')
                .and_then(|r| r.strip_prefix(bst))
                .and_then(|r| r.strip_prefix('}'))
                .ok_or(INVALID)?,
            "bibliography" if !bst.is_empty() => {
                args.strip_prefix("{references}").ok_or(INVALID)?
            }
            "cite" if !bst.is_empty() => {
                let (id, tail) = args
                    .strip_prefix("{pm")
                    .and_then(|r| r.split_once('}'))
                    .ok_or(INVALID)?;
                if id.is_empty() || !id.bytes().all(|c| c.is_ascii_digit()) {
                    return Err(INVALID.into());
                }
                tail
            }
            _ => return Err(INVALID.into()),
        };
    }
    if text.contains('%') || !images.is_empty() {
        return Err(INVALID.into());
    }
    if !references.is_subset(&labels) {
        return Err("交叉引用的目标不存在，请在正文中重新选择公式、图片或表格".into());
    }
    Ok(())
}

fn reference_key(args: &str) -> Result<(&str, &str)> {
    let (key, tail) = args
        .strip_prefix('{')
        .and_then(|s| s.split_once('}'))
        .ok_or(INVALID)?;
    let (kind, id) = key.split_once('-').ok_or(INVALID)?;
    if !matches!(kind, "pmeq" | "pmfig" | "pmtab")
        || id.len() != 32
        || !id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(INVALID.into());
    }
    Ok((key, tail))
}

// A label is only legal directly after the counter is set, on its own line.
// Existing drafts can still emit unlabelled objects.
fn optional_label<'a>(
    text: &'a str,
    prefix: &str,
    labels: &mut HashSet<&'a str>,
) -> Result<&'a str> {
    let Some(args) = text
        .strip_prefix("\n\\label")
        .or_else(|| text.strip_prefix("\r\n\\label"))
    else {
        return Ok(text);
    };
    let (key, tail) = reference_key(args)?;
    if !key.starts_with(prefix) || !labels.insert(key) {
        return Err(INVALID.into());
    }
    tail.strip_prefix('\n')
        .or_else(|| tail.strip_prefix("\r\n"))
        .ok_or_else(|| INVALID.into())
}

// Formula commands are never available to captions, the bibliography or plain
// text. The editor emits grouped scripts and explicit arguments for operators.
fn formula<'a>(text: &'a str, end: &str) -> Result<&'a str> {
    let (expr, tail) = text.split_once(end).ok_or(INVALID)?;
    let expr = expr.trim_matches(['\r', '\n', ' ']);
    if expr.is_empty() || expr.len() > 4096 {
        return Err(INVALID.into());
    }
    math_group(expr, "", 0)?;
    Ok(tail)
}

fn math_group<'a>(mut text: &'a str, end: &str, depth: usize) -> Result<&'a str> {
    if depth > 48 {
        return Err(INVALID.into());
    }
    while !text.is_empty() {
        if !end.is_empty() && text.starts_with(end) {
            return Ok(&text[end.len()..]);
        }
        let byte = text.as_bytes()[0];
        if byte.is_ascii_alphanumeric() || b" +-=<>/()[],.:;!|".contains(&byte) {
            text = &text[1..];
            continue;
        }
        let groups = match byte {
            b'{' => 1,
            b'_' | b'^' => {
                text = &text[1..];
                1
            }
            b'\\' => {
                let rest = &text[1..];
                let len = rest.bytes().take_while(u8::is_ascii_alphabetic).count();
                let (command, args) = rest.split_at(len);
                text = args;
                match command {
                    "frac" => 2,
                    "sqrt" => 1,
                    "mathrm" => {
                        let (word, tail) = args
                            .strip_prefix('{')
                            .and_then(|s| s.split_once('}'))
                            .ok_or(INVALID)?;
                        if word.is_empty() || !word.bytes().all(|c| c.is_ascii_alphabetic()) {
                            return Err(INVALID.into());
                        }
                        text = tail;
                        0
                    }
                    "left" => {
                        text = math_group(
                            args.strip_prefix('(').ok_or(INVALID)?,
                            r"\right)",
                            depth + 1,
                        )?;
                        0
                    }
                    "sum" | "prod" | "int" | "alpha" | "beta" | "gamma" | "delta" | "epsilon"
                    | "theta" | "lambda" | "mu" | "pi" | "sigma" | "tau" | "phi" | "omega"
                    | "Delta" | "Sigma" | "Omega" | "times" | "div" | "pm" | "neq" | "approx"
                    | "leq" | "geq" | "infty" | "cdot" | "in" | "partial" | "nabla" | "to" => 0,
                    _ => return Err(INVALID.into()),
                }
            }
            _ => return Err(INVALID.into()),
        };
        for _ in 0..groups {
            text = math_group(text.strip_prefix('{').ok_or(INVALID)?, "}", depth + 1)?;
        }
    }
    if !end.is_empty() {
        return Err(INVALID.into());
    }
    Ok(text)
}

fn expect<'a>(text: &'a str, token: &str) -> Result<&'a str> {
    text.trim_start()
        .strip_prefix(token)
        .ok_or_else(|| INVALID.into())
}

// Captions and cells permit only escaped text, including accents and escaped
// braces. Delimiters inside those sequences do not finish the field.
fn escaped_field<'a>(text: &'a str, end: &str) -> Result<&'a str> {
    let mut depth = 0;
    let mut chars = text.char_indices();
    while let Some((i, ch)) = chars.next() {
        if depth == 0 && text[i..].starts_with(end) {
            validate_commands(&text[..i], true, "", &[])?;
            return Ok(&text[i + end.len()..]);
        }
        match ch {
            '\\' => {
                chars.next().ok_or(INVALID)?;
            }
            '{' if depth < 8 => depth += 1,
            '}' if depth > 0 => depth -= 1,
            '{' | '}' | '#' | '$' | '&' | '%' | '^' | '_' | '~' => return Err(INVALID.into()),
            _ => {}
        }
    }
    Err(INVALID.into())
}

fn figure<'a>(text: &'a str, filename: &str, labels: &mut HashSet<&'a str>) -> Result<&'a str> {
    let text = expect(text, "[htbp]")?;
    let text = expect(text, r"\centering")?;
    let text = expect(text, r"\includegraphics[width=")?;
    let (width, text) = text.split_once(r"\linewidth]{").ok_or(INVALID)?;
    if width != "1.00" && !matches!(width.as_bytes(), [b'0', b'.', b'1'..=b'9', b'0'..=b'9']) {
        return Err(INVALID.into());
    }
    let text = text
        .strip_prefix(filename)
        .and_then(|s| s.strip_prefix('}'))
        .ok_or(INVALID)?;
    let text = escaped_field(expect(text, r"\caption{")?, "}")?;
    let text = optional_label(text, "pmfig-", labels)?;
    expect(text, r"\end{figure}")
}

fn table<'a>(text: &'a str, labels: &mut HashSet<&'a str>) -> Result<&'a str> {
    let text = expect(text, "[htbp]")?;
    let text = expect(text, r"\centering")?;
    let text = escaped_field(expect(text, r"\caption{")?, "}")?;
    let text = optional_label(text, "pmtab-", labels)?;
    let text = expect(text, r"\small")?;
    // Three-line tables set booktabs rule weights before the tabular. Both
    // lengths are optional so older drafts and \hline tables still validate.
    let (text, _) = table_rule_widths(text)?;
    let text = expect(text, r"\begin{tabular}{")?;
    // Match one of eight fixed layouts; never accept a caller-defined column macro.
    let (cols, text) = (1..=8)
        .find_map(|n| {
            let spec = format!(r"p{{\dimexpr\linewidth/{n}-2\tabcolsep\relax}}").repeat(n);
            text.strip_prefix(&spec)?
                .strip_prefix('}')
                .map(|rest| (n, rest))
        })
        .ok_or(INVALID)?;
    // Three-line tables use booktabs rules; the other styles use \hline with
    // an optional \noalign{\hrule height Npt} carrying the rule weight.
    // The first rule is required and must be a top rule or \hline.
    let (first, rest) = parse_table_rule(text)?.ok_or(INVALID)?;
    if !matches!(first, "top" | "hline") {
        return Err(INVALID.into());
    }
    let mut text = rest.trim_start();
    let mut rows = 0;
    let mut closed = false;
    loop {
        // At most one rule may follow each row. An inner weight of 0 omits
        // the separator, so a missing rule between body rows is valid too.
        // The bottom rule (or a final \hline for older drafts) closes the table.
        if let Some((kind, rest)) = parse_table_rule(text)? {
            text = rest.trim_start();
            match kind {
                "bottom" => closed = true,
                "mid" | "hline" => {
                    if text.starts_with(r"\end{tabular}") {
                        closed = true;
                    }
                }
                _ => return Err(INVALID.into()),
            }
        }
        if text.starts_with(r"\end{tabular}") {
            if rows < 1 || !closed {
                return Err(INVALID.into());
            }
            return expect(expect(text, r"\end{tabular}")?, r"\end{table}");
        }
        if closed || rows >= 18 {
            return Err(INVALID.into());
        }
        for col in 0..cols {
            let delimiter = if col + 1 == cols { r"\\" } else { "&" };
            text = if rows == 0 {
                match text.strip_prefix(r"\textbf{") {
                    Some(rest) => expect(escaped_field(rest, "}")?, delimiter)?,
                    None => escaped_field(text, delimiter)?,
                }
            } else {
                escaped_field(text, delimiter)?
            };
            text = text.trim_start();
        }
        rows += 1;
    }
}

fn check_table_weight(value: &str) -> Result<()> {
    // Weights are written by the editor as "1.00pt"; accept a bounded decimal.
    let number = value.strip_suffix("pt").ok_or(INVALID)?;
    let weight: f32 = number.parse().map_err(|_| INVALID)?;
    if !(0.0..=3.0).contains(&weight) || number.len() > 8 {
        return Err(INVALID.into());
    }
    Ok(())
}

fn parse_table_rule(text: &str) -> Result<Option<(&'static str, &str)>> {
    let text = text.trim_start();
    for (token, kind) in [
        (r"\toprule", "top"),
        (r"\midrule", "mid"),
        (r"\bottomrule", "bottom"),
    ] {
        if let Some(rest) = text.strip_prefix(token) {
            // booktabs rules take no arguments; reject anything attached.
            if rest.starts_with('[') || rest.starts_with('{') {
                return Err(INVALID.into());
            }
            return Ok(Some((kind, rest)));
        }
    }
    if let Some(rest) = text.strip_prefix(r"\hline") {
        let rest = match rest.strip_prefix(r"\noalign{\hrule height ") {
            Some(args) => {
                let (weight, tail) = args.split_once('}').ok_or(INVALID)?;
                check_table_weight(weight)?;
                tail
            }
            None => rest,
        };
        return Ok(Some(("hline", rest)));
    }
    Ok(None)
}

// Consume the optional rule-width declarations emitted before \begin{tabular}.
// Returns the remaining text and the number of declarations seen.
fn table_rule_widths<'a>(mut text: &'a str) -> Result<(&'a str, usize)> {
    let mut count = 0;
    loop {
        let trimmed = text.trim_start();
        let rest = trimmed
            .strip_prefix(r"\setlength{\heavyrulewidth}{")
            .or_else(|| trimmed.strip_prefix(r"\setlength{\lightrulewidth}{"));
        let Some(rest) = rest else { break };
        let (weight, tail) = rest.split_once('}').ok_or(INVALID)?;
        check_table_weight(weight)?;
        text = tail;
        count += 1;
    }
    Ok((text, count))
}

fn find_engine(
    configured: impl Iterator<Item = PathBuf>,
    search_path: &std::ffi::OsStr,
) -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "tectonic.exe"
    } else {
        "tectonic"
    };
    // Never interpret a relative or empty PATH entry against the current
    // document's directory. Keep the process environment isolated below.
    configured
        .chain(env::split_paths(search_path).map(|dir| dir.join(name)))
        .filter(|file| file.is_absolute())
        .find(|file| {
            let Ok(metadata) = file.metadata() else {
                return false;
            };
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if metadata.permissions().mode() & 0o111 == 0 {
                    return false;
                }
            }
            metadata.is_file()
        })
}

fn executable() -> Option<PathBuf> {
    let custom = env::var("PAPER_MAKER_TECTONIC").ok();
    let mut candidates = vec![custom.as_deref(), option_env!("PAPER_MAKER_TECTONIC")];
    #[cfg(target_os = "macos")]
    candidates.extend([
        Some("/opt/homebrew/bin/tectonic"),
        Some("/opt/local/bin/tectonic"),
    ]);
    #[cfg(unix)]
    candidates.extend([Some("/usr/local/bin/tectonic"), Some("/usr/bin/tectonic")]);
    #[cfg(unix)]
    candidates.extend([Some("~/.local/bin/tectonic"), Some("~/.cargo/bin/tectonic")]);
    #[cfg(windows)]
    candidates.extend([
        Some(r"C:\Program Files\Tectonic\tectonic.exe"),
        Some("~/.cargo/bin/tectonic.exe"),
    ]);

    let configured =
        candidates
            .into_iter()
            .flatten()
            .filter_map(|name| match name.strip_prefix("~/") {
                Some(relative) => Some(env::home_dir()?.join(relative)),
                None => Some(PathBuf::from(name)),
            });
    find_engine(configured, &env::var_os("PATH").unwrap_or_default())
}

pub fn check_pdf(bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_PDF {
        return Err("排版结果超过 32 MB".into());
    }
    if !bytes.starts_with(b"%PDF-") {
        return Err("未生成有效的 PDF 文件".into());
    }
    Ok(())
}

fn private_dir() -> Result<tempfile::TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix("paper-maker-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    builder.tempdir().map_err(|_| "无法创建临时排版目录".into())
}

enum Run<'a> {
    Offline,
    Verify(&'a Setup<'a>),
    Prepare(&'a Setup<'a>),
}

// Drafts always use cache-only mode. Only the built-in template probe can
// enable downloads. The setup's offline verification can be cancelled too.
fn run_engine(binary: &Path, dir: &Path, acm: bool, mode: Run<'_>) -> Result<bool> {
    let online = matches!(mode, Run::Prepare(_));
    let setup = match mode {
        Run::Offline => None,
        Run::Prepare(job) | Run::Verify(job) => Some(job),
    };
    let mut cmd = Command::new(binary);
    cmd.current_dir(dir)
        .env_clear()
        .args(["--untrusted", "--keep-logs"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let notes = dir.join("progress.txt");
    if online {
        // Only the built-in probe's output is inspected to count downloads.
        cmd.stdout(fs::File::create(&notes).map_err(|_| "无法记录模板准备进度")?);
    } else {
        cmd.arg("-C")
            .env("HTTPS_PROXY", "http://127.0.0.1:0")
            .env("HTTP_PROXY", "http://127.0.0.1:0");
    }
    // acmart reads its log via hyperxmp. Tectonic then classifies the log as an
    // intermediate. Keep it for the checks below, inside the private tempdir.
    if acm {
        cmd.arg("--keep-intermediates");
    }
    cmd.arg("paper.tex");
    for key in [
        "HOME",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "SystemRoot",
        "XDG_CACHE_HOME",
    ] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    for key in ["TMPDIR", "TMP", "TEMP"] {
        cmd.env(key, dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| "无法启动 Tectonic，请检查安装和权限")?;
    let start = Instant::now();
    let mut last = Instant::now();
    let mut count = 0;
    let timeout = Duration::from_secs(if online { 900 } else { 30 });
    loop {
        if let Some(setup) = setup {
            if setup.check().is_err() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(setup::CANCELLED.into());
            }
            if online && last.elapsed() >= Duration::from_millis(350) {
                last = Instant::now();
                if let Ok(text) = fs::read_to_string(&notes) {
                    let n = text
                        .lines()
                        .filter(|line| line.starts_with("note: downloading "))
                        .count();
                    if n > count {
                        count = n;
                        setup.progress("resources", count, 0)
                    }
                }
            }
        }
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status.success()),
            Ok(None) if start.elapsed() < timeout => {
                thread::sleep(Duration::from_millis(if online { 80 } else { 25 }))
            }
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(if result.is_err() {
                    "排版进程出错"
                } else if online {
                    "排版资源下载超时，请检查网络后重试"
                } else {
                    "排版超过 30 秒，已停止"
                }
                .into());
            }
        }
    }
}

enum Outcome {
    Pdf(Vec<u8>),
    Incomplete(&'static str),
}

fn typeset_offline(
    binary: &Path,
    manuscript: &str,
    bib: Option<&str>,
    images: Vec<(String, Vec<u8>)>,
) -> Result<Outcome> {
    let work = private_dir()?;
    let dir = work.path();
    fs::write(dir.join("paper.tex"), manuscript).map_err(|_| "无法写入临时排版目录")?;
    if let Some(bib) = bib {
        fs::write(dir.join("references.bib"), bib).map_err(|_| "无法写入临时参考文献")?;
    }
    for (name, bytes) in images {
        fs::write(dir.join(name), bytes).map_err(|_| "无法写入临时插图")?;
    }
    if !run_engine(
        binary,
        dir,
        manuscript.starts_with(include_str!("templates/acm.tex")),
        Run::Offline,
    )? {
        return Ok(Outcome::Incomplete(
            "排版失败，请检查稿件内容、字体和模板资源",
        ));
    }
    // Never expose compiler logs, which can contain draft text and local paths.
    let bytes = fs::read(dir.join("paper.log")).map_err(|_| "无法核对排版日志")?;
    let log = String::from_utf8_lossy(&bytes);
    if log.contains("Missing character:") || log.contains("Invalid UTF-8") {
        return Err("当前字体缺少稿件中的字符，请检查特殊符号或导出 LaTeX 源码".into());
    }
    if log.contains("undefined citations") || log.contains("undefined references") {
        return Ok(Outcome::Incomplete(
            "有引用未能生成，请检查文献引用和交叉引用",
        ));
    }
    let mut pdf = Vec::new();
    fs::File::open(dir.join("paper.pdf"))
        .and_then(|f| f.take(MAX_PDF as u64 + 1).read_to_end(&mut pdf))
        .map_err(|_| "无法读取排版结果")?;
    check_pdf(&pdf)?;
    Ok(Outcome::Pdf(pdf))
}

#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum CompileFailure {
    Message(String),
    Setup {
        kind: &'static str,
        status: engine::Status,
        profile: resources::Profile,
    },
}

impl From<String> for CompileFailure {
    fn from(value: String) -> Self {
        Self::Message(value)
    }
}

fn compile_local(
    tex: &str,
    encoded: &[String],
    root: &Path,
    system: Option<PathBuf>,
) -> std::result::Result<Vec<u8>, CompileFailure> {
    let images = decode_images(encoded)?;
    let (manuscript, bib) = split_source(tex, &images)?;
    let profile = resources::Profile::from_validated(&manuscript)?;
    let (binary, status) = engine::inspect(system, root);
    let needs_setup = || CompileFailure::Setup {
        kind: "pdf_setup",
        status,
        profile,
    };
    let Some(binary) = binary else {
        return Err(needs_setup());
    };
    match typeset_offline(&binary, &manuscript, bib, images)? {
        Outcome::Pdf(pdf) => Ok(pdf),
        // A malformed draft should not trigger a spurious installation prompt.
        // Check a fixed probe offline and report the original error if it works.
        Outcome::Incomplete(message) if profile.test(&binary, Run::Offline)? => {
            Err(CompileFailure::Message(message.into()))
        }
        Outcome::Incomplete(_) => Err(needs_setup()),
    }
}

#[cfg(test)]
fn compile(tex: &str, encoded: &[String]) -> Result<Vec<u8>> {
    let root = private_dir()?;
    compile_local(tex, encoded, root.path(), executable()).map_err(|e| match e {
        CompileFailure::Message(m) => m,
        CompileFailure::Setup { .. } => "缺少离线排版环境".into(),
    })
}

#[tauri::command]
pub async fn compile_paper(
    app: tauri::AppHandle,
    tex: String,
    images: Option<Vec<String>>,
) -> std::result::Result<Response, CompileFailure> {
    let root = setup::tools_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = COMPILING.try_lock().map_err(|_| setup::BUSY.to_string())?;
        compile_local(
            &tex,
            images.as_deref().unwrap_or_default(),
            &root,
            executable(),
        )
    })
    .await
    .map_err(|_| "本地排版任务中断".to_string())?
    .map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_search_prefers_configured_files_and_skips_unusable_entries() {
        let root = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) {
            "tectonic.exe"
        } else {
            "tectonic"
        };
        let bin = root.path().join("local tools");
        fs::create_dir(&bin).unwrap();
        let installed = bin.join(name);
        let configured = root.path().join("custom-engine");
        for file in [&installed, &configured] {
            fs::write(file, []).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(file, fs::Permissions::from_mode(0o700)).unwrap();
            }
        }
        let paths = env::join_paths([std::path::Path::new("."), &bin]).unwrap();
        assert_eq!(
            find_engine([configured.clone()].into_iter(), &paths),
            Some(configured.clone())
        );
        assert_eq!(
            find_engine(
                [bin.clone(), root.path().join("missing")].into_iter(),
                &paths
            ),
            Some(installed.clone())
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&configured, fs::Permissions::from_mode(0o600)).unwrap();
            assert_eq!(
                find_engine([configured].into_iter(), &paths),
                Some(installed)
            );
        }
        let relative = env::join_paths([".", "", "bin"]).unwrap();
        assert_eq!(
            find_engine([PathBuf::from("Cargo.toml")].into_iter(), &relative),
            None
        );
    }

    const PLAIN: &str = r"\title{2026 \& IEEE}
\author{}\begin{document}\maketitle
\section{Results}\textbf{100\%}\newline{}\textit{Done.}
\end{document}";
    const REFERENCES: &str = r#"\begin{filecontents*}{references.bib}
@misc{pm1,
  title = {{A \& B}},
  author = {{\L}ukasz Kaiser and Heinrich K{\"u}ttler},
  year = {2026}
}
\end{filecontents*}
\title{IEEE sample}
\author{\IEEEauthorblockN{Paper Maker}}
\begin{document}\maketitle
A reference \cite{pm1}.
\bibliographystyle{IEEEtran}
\bibliography{references}
\end{document}"#;

    fn mixed_references() -> String {
        REFERENCES
            .replace(
                "@misc{pm1,",
                r"@article{pm2,
  title = {{A journal paper}},
  author = {Demo, Alex},
  journal = {Test \& Demo},
  year = {2026},
  volume = {22},
  number = {5},
  pages = {11--15},
  doi = {10.1234/sample\_a},
  note = {doi: 10.1234/sample\_a}
}
@misc{pm1,",
            )
            .replace("A reference", r"Article \cite{pm2}. A reference")
    }

    #[test]
    fn split_builtin_documents() {
        let plain = format!("{PREAMBLE}{PLAIN}\n");
        assert_eq!(split_source(&plain, &[]).unwrap(), (plain.clone(), None));
        let sample = format!("{PREAMBLE}{CJK}{REFERENCES}");
        let (tex, bib) = split_source(&sample, &[]).unwrap();
        assert!(tex.starts_with(&format!("{PREAMBLE}{CJK}")));
        assert!(!tex.contains("filecontents"));
        assert!(bib.unwrap().contains(r"{\L}ukasz"));
        let mixed = format!("{PREAMBLE}{}", mixed_references());
        assert!(split_source(&mixed, &[]).is_ok());
        assert!(split_source(&mixed.replace("@misc", "@preamble"), &[]).is_err());
        for kind in [
            "@book",
            "@inproceedings",
            "@techreport",
            "@phdthesis",
            "@incollection",
        ] {
            assert!(split_source(&mixed.replace("@article", kind), &[]).is_ok());
        }
        for kind in ["@string", "@preamble", "@other", "@book{pm1} @string"] {
            assert!(split_source(&mixed.replace("@article", kind), &[]).is_err());
        }
        assert!(split_source(&mixed.replace("Demo, Alex", r"\input{other}"), &[]).is_err());
    }

    #[test]
    fn rejects_non_template_content() {
        let sample = format!("{PREAMBLE}{REFERENCES}");
        for (a, b) in [
            ("A reference", r"\input{elsewhere}"),
            ("A reference", "^^5c"),
            ("A reference", "%comment"),
            ("A reference", r"\begin{filecontents*}{another}"),
            ("A reference", r"\begin{other}"),
            ("A reference", r"\usepackage{x}"),
            ("A reference", "\0"),
            ("A reference", r"\cite{other}"),
            ("references.bib", "../references.bib"),
            ("@misc", "@preamble"),
            ("Kaiser", r"\input{other}"),
            ("{references}", "{../other}"),
            ("{IEEEtran}", "{../other}"),
        ] {
            assert!(split_source(&sample.replace(a, b), &[]).is_err(), "{b:?}");
        }
        assert!(split_source(PLAIN, &[]).is_err());
        assert!(
            split_source(
                &format!("{PREAMBLE}{PLAIN}{}", " ".repeat(1024 * 1024)),
                &[]
            )
            .is_err()
        );
        assert!(check_pdf(b"broken").is_err());
    }

    #[test]
    fn template_boundaries() {
        for &(id, header, bst) in TEMPLATES {
            let body = if bst == "elsarticle-num" {
                "\\begin{document}\n\\begin{frontmatter}\n\\title{Test}\n\\end{frontmatter}\n\\end{document}"
            } else {
                PLAIN
            };
            let sample = format!("{header}{body}");
            assert!(split_source(&sample, &[]).is_ok());
            let profile = resources::Profile::from_validated(&sample).unwrap();
            assert_eq!(profile.template, id);
            assert!(!profile.chinese);
            for injected in [
                r"\input{other}",
                r"\bibliographystyle{wrong}",
                r"\usepackage{foo}",
                r"\write18{foo}",
            ] {
                assert!(
                    split_source(
                        &sample.replace("title{", &format!("title{{{injected}")),
                        &[]
                    )
                    .is_err()
                );
            }
            if bst != "IEEEtran" {
                assert!(split_source(&format!("{header}{REFERENCES}"), &[]).is_err());
            }
        }
    }

    fn with_body(body: &str) -> String {
        format!("{PREAMBLE}{}", PLAIN.replace("Done.", body))
    }

    #[test]
    fn math_is_restricted_to_balanced_editor_expressions() {
        let valid = r"\(\sum_{i=1}^{n}{x}_{i}\to \infty\)
\begin{equation}
A(Q,K,V)=\mathrm{softmax}\left(\frac{Q{K}^{T}}{\sqrt{{d}_{k}}}\right)V
\end{equation}";
        assert!(split_source(&with_body(valid), &[]).is_ok());
        for expr in [
            r"\(",
            r"\)",
            r"\(\)",
            r"\sqrt{3}",
            r"\(\sqrt\)",
            r"\(\frac{x}\)",
            r"\(\left(x\)",
            r"\(\right)\)",
            r"\(\mathrm{a\input{x}}\)",
            r"\(\alpha%ignored\)",
            r"\(x}y{\)",
            r"\(z_1\)",
            r"\(\includegraphics{a}\)",
            r"\begin{equation}x\)",
            r"\begin{equation}\end{document}\end{equation}",
            r"\begin{equation}\input{file}\end{equation}",
            r"\(\begin{equation}x\end{equation}\)",
        ] {
            assert!(split_source(&with_body(expr), &[]).is_err(), "{expr}");
        }
        let too_deep = format!(r"\({}x{}\)", "{".repeat(49), "}".repeat(49));
        assert!(split_source(&with_body(&too_deep), &[]).is_err());
        let too_long = format!(r"\({}\)", "x".repeat(4097));
        assert!(split_source(&with_body(&too_long), &[]).is_err());
        let bib = format!("{PREAMBLE}{}", REFERENCES.replace("Kaiser", r"\(\alpha\)"));
        assert!(split_source(&bib, &[]).is_err());
    }

    fn test_raster(width: u32, format: ImageFormat) -> String {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, 4)
            .write_to(&mut bytes, format)
            .unwrap();
        STANDARD.encode(bytes.into_inner())
    }

    #[test]
    fn image_data_must_be_bounded_and_decodable() {
        for bad in [
            "not base64".to_string(),
            STANDARD.encode(b"<svg/>"),
            STANDARD.encode(b"\x89PNG\r\n\x1a\n\0\0\0\0IEND\xaeB\x60\x82"),
            STANDARD.encode(b"\xff\xd8\xff\x00\xff\xd9"),
            test_raster(8193, ImageFormat::Png),
            STANDARD.encode(vec![0; MAX_IMAGE_BYTES + 1]),
        ] {
            assert!(decode_images(&[bad]).is_err());
        }
        let small = test_raster(8, ImageFormat::Jpeg);
        assert!(decode_images(&vec![small.clone(); MAX_IMAGES + 1]).is_err());
        assert_eq!(
            decode_images(&vec![small; MAX_IMAGES]).unwrap().len(),
            MAX_IMAGES
        );
    }

    const FIGURE: &str = r"\begin{figure}[htbp]
\centering
\includegraphics[width=0.85\linewidth]{pm-image-1.png}
\caption{Image \& chart at 85\% \{test\}}
\end{figure}";

    #[test]
    fn graphics_must_match_the_ordered_attachments_exactly() {
        let png = test_raster(8, ImageFormat::Png);
        let jpg = test_raster(6, ImageFormat::Jpeg);
        let images = decode_images(&[png, jpg]).unwrap();
        assert_eq!(images[0].0, "pm-image-1.png");
        assert_eq!(images[1].0, "pm-image-2.jpg");
        let second = FIGURE.replace("1.png", "2.jpg").replace("0.85", "1.00");
        let text = with_body(&format!("{FIGURE}\n{second}"));
        assert!(split_source(&text, &images).is_ok());
        assert!(split_source(&text, &images[..1]).is_err());
        assert!(split_source(&with_body(FIGURE), &images).is_err());
        for (from, to) in [
            ("1.png", "1.jpg"),
            ("pm-image-", "../pm-image-"),
            ("pm-image-", r"C:\pm-image-"),
            ("pm-image-", "/pm-image-"),
            ("pm-image-", r"\input{other}"),
            ("2.jpg", "1.png"),
            ("0.85", "0.09"),
            ("1.00", "1.01"),
            ("0.85", "1,angle=90,width=0.85"),
            ("Image", r"\input{foo}"),
        ] {
            assert!(
                split_source(&text.replace(from, to), &images).is_err(),
                "{to}"
            );
        }
        let raw = with_body(r"\includegraphics[width=0.85\linewidth]{pm-image-1.png}");
        assert!(split_source(&raw, &images[..1]).is_err());
    }

    const TABLE: &str = r"\begin{table}[htbp]
\centering
\caption{Results \& comparisons}
\small
\begin{tabular}{p{\dimexpr\linewidth/2-2\tabcolsep\relax}p{\dimexpr\linewidth/2-2\tabcolsep\relax}}
\hline
\textbf{Method} & \textbf{Score} \\
\hline
A \& B & 85\% \\
\hline
\end{tabular}
\end{table}";

    const EQUATION: &str = r"\begin{equation}
\label{pmeq-0123456789abcdef0123456789abcdef}
x+y
\end{equation}";
    const EQUATION_REF: &str = r"Eq.~(\ref{pmeq-0123456789abcdef0123456789abcdef})";

    #[test]
    fn cross_references_resolve_before_and_after_their_objects() {
        let figure = FIGURE.replace(
            r"\end{figure}",
            r"\label{pmfig-a123456789abcdef0123456789abcdef}
\end{figure}",
        );
        let table = TABLE.replace(
            r"\small",
            r"\label{pmtab-b123456789abcdef0123456789abcdef}
\small",
        );
        let refs = format!(
            r"{EQUATION_REF}, Fig.~\ref{{pmfig-a123456789abcdef0123456789abcdef}}, Table~\ref{{pmtab-b123456789abcdef0123456789abcdef}}."
        );
        let text = with_body(&format!("{refs}\n{table}\n{EQUATION}\n{figure}\n{refs}"));
        let images = decode_images(&[test_raster(8, ImageFormat::Png)]).unwrap();
        assert!(split_source(&text, &images).is_ok());
        for (from, to) in [
            ("pmfig-", "pmeq-"),
            ("pmtab-", "pmfig-"),
            ("pmeq-", "pmtab-"),
            ("Image", EQUATION_REF),
            ("Method", EQUATION_REF),
            ("x+y", EQUATION_REF),
            ("x+y", ""),
            (&table, ""),
            (&figure, FIGURE),
        ] {
            assert!(
                split_source(&text.replace(from, to), &images).is_err(),
                "{from}"
            );
        }
    }

    #[test]
    fn cross_reference_keys_and_placement_are_restricted() {
        let text = with_body(&format!("{EQUATION_REF}\n{EQUATION}"));
        assert!(split_source(&text, &[]).is_ok());
        assert!(split_source(&with_body(EQUATION), &[]).is_ok());
        assert!(split_source(&with_body(EQUATION_REF), &[]).is_err());
        assert!(split_source(&with_body(&EQUATION.repeat(2)), &[]).is_err());
        let label = EQUATION.lines().nth(1).unwrap();
        assert!(split_source(&with_body(label), &[]).is_err());
        assert!(split_source(&with_body(&format!(r"\({label}x\)")), &[]).is_err());
        for invalid in [
            "pmeq-",
            "pmeq-0123456789abcdef0123456789abcdeF",
            "pmeq-0123456789abcdef0123456789abcdef0",
            "pmeq-0123456789abcdef0123456789abcde~",
            "pmeq-0123456789abcdef0123456789abcde%",
            "pmeq-0123456789abcdef0123456789abcde ",
            r"pmeq-0123456789abcdef0123456\input{x}",
            "../other",
        ] {
            let bad = text.replace("pmeq-0123456789abcdef0123456789abcdef", invalid);
            assert!(split_source(&bad, &[]).is_err(), "{invalid}");
        }
        let bib = REFERENCES
            .replace("Kaiser", EQUATION_REF)
            .replace("A reference", EQUATION);
        assert!(split_source(&format!("{PREAMBLE}{bib}"), &[]).is_err());
    }

    #[test]
    fn table_layout_and_cell_boundaries_are_fixed() {
        let table = with_body(TABLE);
        assert!(split_source(&table, &[]).is_ok());
        for (from, to) in [
            ("Method", r"\includegraphics{foo}"),
            ("Score", r"\input{bad}"),
            ("/2-2", "/0-2"),
            ("p{", "l@{"),
            ("A ", r"\hline "),
            (r"\&", "&"),
            ("85", r"\end{tabular}"),
            ("85", r"\relax"),
            (r" \\", ""),
            (r"\end{table}", ""),
            (r"\hline", ""),
        ] {
            assert!(split_source(&table.replace(from, to), &[]).is_err(), "{to}");
        }
        let rows = "one & two \\\\\n";
        assert!(split_source(&table.replace(r"A \& B & 85\% \\", &rows.repeat(17)), &[]).is_ok());
        assert!(split_source(&table.replace(r"A \& B & 85\% \\", &rows.repeat(18)), &[]).is_err());
    }

    #[test]
    fn missing_engine_requests_setup_without_creating_or_uploading_anything() {
        let work = private_dir().unwrap();
        let unique = "Private manuscript text";
        let tex = format!("{PREAMBLE}{CJK}{}", PLAIN.replace("Results", unique));
        let Err(CompileFailure::Setup {
            status, profile, ..
        }) = compile_local(&tex, &[], work.path(), None)
        else {
            panic!("a missing engine must request approval");
        };
        assert!(matches!(status.origin, "missing" | "unsupported"));
        assert_eq!(profile.template, "ieee");
        assert!(profile.chinese);
        assert!(!serde_json::to_string(&profile).unwrap().contains(unique));
        assert_eq!(fs::read_dir(work.path()).unwrap().count(), 0);
        assert!(matches!(
            compile_local("invalid", &[], work.path(), None),
            Err(CompileFailure::Message(_))
        ));
        assert!(resources::Profile::new("../../template", false).is_err());
    }

    #[test]
    #[ignore = "explicit Tectonic release download and official template bundle check"]
    fn check_pdf_download() {
        let root = private_dir().unwrap();
        let binary = tauri::async_runtime::block_on(async {
            let dir = root.path().to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                let setup = Setup {
                    root: &dir,
                    stop: &std::sync::atomic::AtomicBool::new(false),
                    allow_engine_download: true,
                    send: &|p| {
                        if p.stage != "download" || p.completed == p.total {
                            println!("{} {}", p.stage, p.completed)
                        }
                    },
                };
                if let Some(folder) = env::var_os("PAPER_MAKER_TEST_ARCHIVES") {
                    engine::check_archives(Path::new(&folder), &setup)
                } else {
                    engine::install(&setup).unwrap()
                }
            })
            .await
            .unwrap()
        });
        assert_eq!(engine::inspect(None, root.path()).0.as_ref(), Some(&binary));
        let setup = Setup {
            root: root.path(),
            stop: &std::sync::atomic::AtomicBool::new(false),
            allow_engine_download: false,
            send: &|p| {
                if p.completed % 25 == 0 {
                    println!("{} {}", p.stage, p.completed)
                }
            },
        };
        let chinese = env::var_os("PAPER_MAKER_TEST_CJK").is_some();
        let mut node = Command::new("node");
        node.args([
            "--experimental-strip-types",
            "../tests/render-templates.mjs",
        ]);
        if chinese {
            node.arg("--chinese");
        }
        let output = node.output().unwrap();
        assert!(output.status.success());
        let samples: Vec<(String, String)> = serde_json::from_slice(&output.stdout).unwrap();
        let images = [STANDARD.encode(include_bytes!("../../src/attention-example.png"))];
        for (id, tex) in samples {
            let profile = resources::Profile::from_validated(&tex).unwrap();
            assert_eq!(profile.template, id);
            assert_eq!(profile.chinese, chinese);
            profile
                .prepare(&binary, &setup)
                .unwrap_or_else(|e| panic!("{id} preparation: {e}"));
            let pdf = compile_local(&tex, &images, root.path(), None)
                .unwrap_or_else(|e| panic!("{id} offline: {}", serde_json::to_string(&e).unwrap()));
            assert!(pdf.starts_with(b"%PDF-"));
            println!("Verified offline {id}, {} bytes", pdf.len());
        }
    }

    #[test]
    #[ignore = "Requires Node, local Tectonic, cached classes and CJK fonts"]
    fn compile_offline() {
        for sample in [PLAIN, REFERENCES, &mixed_references()] {
            let pdf = compile(&format!("{PREAMBLE}{sample}"), &[]).unwrap();
            assert!(pdf.starts_with(b"%PDF-"));
        }
        let extra = format!(
            r"\(\int_{{0}}^{{1}} x\cdot y\)
{TABLE}
{}",
            FIGURE.replace("1.png", "1.jpg")
        );
        let tex = format!("{PREAMBLE}{}", PLAIN.replace(r"\section{Results}", &extra));
        let jpg = test_raster(8, ImageFormat::Jpeg);
        assert!(compile(&tex, &[jpg]).unwrap().starts_with(b"%PDF-"));
        let output = Command::new("node")
            .args([
                "--experimental-strip-types",
                "../tests/render-templates.mjs",
            ])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let samples: Vec<(String, String)> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(samples.len(), TEMPLATES.len());
        let images = [STANDARD.encode(include_bytes!("../../src/attention-example.png"))];
        for (id, tex) in samples {
            assert!(tex.contains(r"\begin{equation}"));
            assert!(tex.contains(r"\begin{figure}"));
            assert!(tex.contains(r"\begin{table}"));
            let pdf = compile(&tex, &images).unwrap_or_else(|err| panic!("{id}: {err}"));
            assert!(pdf.starts_with(b"%PDF-"));
            println!("Compiled {id} ({} bytes)", pdf.len());
        }
    }
}
