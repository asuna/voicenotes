---
'voicenotes': patch
---

zh: 修问答「引用来源」和正文对不上：检索会把多条段落交给模型，但回答通常只引用其中两三条，之前面板会把检索到的段落全部列出来（正文 2 个引用、下面 15 条来源）。现在只列回答里真正用 `[n]` 引用到的段落；回答一个都没引用时才退回展示完整检索列表。导出对话时的引用清单也同步只看被引用的段落。
en: The Ask sources panel no longer claims more sources than the answer uses. Retrieval hands the model several passages but an answer typically cites two or three, so the panel used to list them all (two citations in the text, fifteen sources below). Only the passages an answer actually marks with `[n]` are listed now, falling back to the full retrieval set when the answer cites nothing; the exported conversation's source list follows the same rule.
