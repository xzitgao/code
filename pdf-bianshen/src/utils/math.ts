/**
 * LaTeX → MathML → OMML（Word 原生公式 XML）。
 * temml 负责 TeX 解析（纯 JS，不依赖 DOM 布局），mathml2omml 负责转 Word 公式标记。
 */
import temml from 'temml'
import { mml2omml } from 'mathml2omml'

/** 返回可直接嵌进 document.xml 的 <m:oMath>…</m:oMath>；失败返回 null */
export function latexToOmml(latex: string): string | null {
  const tex = latex.trim()
  if (!tex) return null
  try {
    const mathml = temml.renderToString(tex, { throwOnError: false, displayMode: false })
    const omml = mml2omml(mathml)
    if (!omml || !omml.includes('<m:oMath')) return null
    return omml
  } catch {
    return null
  }
}
