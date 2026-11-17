---
'voicenotes': patch
---

zh: 思维导图的时间锚点不再整段塌成同一个时间（如全是 0:00 或 7:37）。匹配器现在可以跨相邻转录片段匹配标签，并且匹配不到原句的节点会在前后已锚定节点之间按真实录音片段均匀铺开，时间互不相同且递增。

en: Mind-map time anchors no longer collapse onto one timestamp (such as every node at 0:00 or 7:37). Labels now match across adjacent transcript segments, and nodes that match nothing are spread over the real segments between the anchors around them, so their times stay distinct and increasing.
