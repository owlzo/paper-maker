//! Only a fixed template probe runs with network access. It is written to a
//! private directory that never contains a user's manuscript or attachments.
use super::{CJK, Result, Run, Setup, TEMPLATES, private_dir, run_engine};
use serde::Serialize;
use std::{fs, path::Path};

const BIB: &str = r#"@article{sample,
  author = {Researcher, A.},
  title = {Example publication},
  journal = {Research},
  year = {2020},
  volume = {1},
  number = {2},
  pages = {1--3},
  doi = {10.1000/test}
}
@misc{online,
  title = {{Technical report}},
  author = {Doe, A. and Tester, {\L}ukasz},
  year = {2021},
  howpublished = {Preprint},
  url = {https://example.org/abs/0000.00001}
}"#;

const BODY: &str = r"\section{Introduction}
A \textbf{test} with \textit{italics}, \textbf{\textit{both}} and \texttt{type}.
Text, numbers, a footnote\footnote{Notes 123.} and a reference to Fig.~\ref{f}.
\begin{equation}
 A(Q,K,V)=\mathrm{softmax}\left(\frac{QK^T}{\sqrt{d_k}}\right)V
\end{equation}
\begin{equation}
\frac{\sum_{i=1}^{n} x_i}{n} \leq \int_0^1 \sqrt{x}\, dx + 2\pi \cdot \alpha^2
\end{equation}
Inline $1+x_{a_1}^2\geq\mathit{x}\times\mathrm{a}$.
\begin{figure}[htbp]\centering
\includegraphics[width=0.5\linewidth]{sample.png}
\caption{Example figure.}\label{f}
\end{figure}
\begin{table}[htbp]\centering
\caption{Example table.}
\small\begin{tabular}{ll}\hline \textbf{Item}&\textbf{Result}\\ \hline A&1\\ \hline\end{tabular}
\end{table}
";

#[derive(Clone, Copy, Serialize)]
pub struct Profile {
    pub template: &'static str,
    pub chinese: bool,
}

impl Profile {
    pub fn new(template: &str, chinese: bool) -> Result<Self> {
        let &(template, ..) = TEMPLATES
            .iter()
            .find(|&&(id, ..)| id == template)
            .ok_or("不支持的排版模板")?;
        Ok(Self { template, chinese })
    }

    pub fn from_validated(tex: &str) -> Result<Self> {
        for &(id, header, _) in TEMPLATES {
            if let Some(tail) = tex.strip_prefix(header) {
                return Self::new(
                    id,
                    tail.starts_with(CJK)
                        || tail.starts_with(include_str!("../templates/acm-cjk.tex")),
                );
            }
        }
        Err(super::INVALID.into())
    }

    fn probe(self) -> String {
        let &(_, header, bst) = TEMPLATES
            .iter()
            .find(|&&(id, ..)| id == self.template)
            .expect("validated template");
        let mut tex = String::from(header);
        if self.chinese {
            tex.push_str(if self.template == "acm" {
                include_str!("../templates/acm-cjk.tex")
            } else {
                CJK
            });
        }
        let elsevier = bst == "elsarticle-num";
        if elsevier {
            tex.push_str("\\begin{document}\n\\begin{frontmatter}\n")
        }
        tex.push_str(if self.chinese {
            "\\title{本地排版测试}\n"
        } else {
            "\\title{Paper Maker}\n"
        });
        tex.push_str(match self.template {
            "ieee" => {
                "\\author{\\IEEEauthorblockN{A. Researcher}\\IEEEauthorblockA{Research Group}}\n"
            }
            "ieee-journal" => "\\author{A. Researcher\\thanks{Research Group}}\n",
            "plain" | "review" => "\\author{A. Researcher\\pmaffiliation{Research Group}}\n",
            _ => "\\author{A. Researcher}\n",
        });
        match self.template {
            "acm" => tex.push_str("\\affiliation{\\institution{Research Group}\\country{}}\n"),
            "lncs" => tex.push_str("\\institute{Research Group}\n"),
            "elsevier" | "elsevier-5p" => tex.push_str("\\address{Research Group}\n"),
            _ => {}
        }
        if !elsevier {
            tex.push_str("\\begin{document}\n")
        }
        if !elsevier && self.template != "acm" {
            tex.push_str("\\maketitle\n")
        }
        tex.push_str("\\begin{abstract}A short abstract.\n");
        if self.template == "lncs" {
            tex.push_str("\\keywords{paper \\and test}\n");
        }
        tex.push_str("\\end{abstract}\n");
        if elsevier {
            tex.push_str("\\begin{keyword}paper\\sep test\\end{keyword}\n\\end{frontmatter}\n")
        }
        if self.template == "acm" {
            tex.push_str("\\keywords{paper, test}\n\\maketitle\n")
        }
        if bst == "IEEEtran" {
            tex.push_str("\\begin{IEEEkeywords}paper, test\\end{IEEEkeywords}\n")
        }
        if self.chinese {
            tex.push_str("中文排版测试。\\textbf{示例}\\textit{文字}\n");
        }
        tex.push_str(BODY);
        if !bst.is_empty() {
            tex.push_str(&format!("See \\cite{{sample,online}}.\n\\bibliographystyle{{{bst}}}\n\\bibliography{{references}}\n"));
        } else {
            tex.push_str(
                "\\section*{References}\n\\pmreference{A. Author, \\textit{Title}, 2020.}\n",
            );
        }
        tex.push_str("\\end{document}\n");
        tex
    }

    pub(super) fn test(self, binary: &Path, mode: Run<'_>) -> Result<bool> {
        let work = private_dir()?;
        let dir = work.path();
        let tex = self.probe();
        fs::write(dir.join("paper.tex"), tex.as_bytes())
            .and_then(|_| fs::write(dir.join("references.bib"), BIB))
            .and_then(|_| {
                fs::write(
                    dir.join("sample.png"),
                    include_bytes!("../../../src/attention-example.png"),
                )
            })
            .map_err(|_| "无法创建模板测试文件")?;
        if !run_engine(binary, dir, self.template == "acm", mode)? {
            return Ok(false);
        }
        let log = fs::read(dir.join("paper.log")).map_err(|_| "无法核对模板测试结果")?;
        let log = String::from_utf8_lossy(&log);
        Ok(!log.contains("undefined citations")
            && !log.contains("undefined references")
            && !log.contains("Missing character:")
            && dir.join("paper.pdf").is_file())
    }

    pub(super) fn prepare(self, binary: &Path, setup: &Setup<'_>) -> Result<()> {
        setup.check()?;
        setup.progress("checking", 0, 0);
        if self.test(binary, Run::Verify(setup))? {
            return setup.check();
        }
        setup.check()?;
        setup.progress("resources", 0, 0);
        let generated = self.test(binary, Run::Prepare(setup))?;
        setup.check()?;
        setup.progress("checking", 0, 0);
        if !generated || !self.test(binary, Run::Verify(setup))? {
            return Err(if self.chinese {
                "中文排版资源尚未就绪，请检查网络和宋体或 Noto Serif CJK SC 字体"
            } else {
                "未能备齐模板资源，请检查网络后重试，已下载的资源可继续复用"
            }
            .into());
        }
        setup.check()
    }
}
