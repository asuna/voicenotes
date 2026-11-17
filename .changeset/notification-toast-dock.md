---
'voicenotes': patch
---

Add a bottom-right floating notification dock using shadcn Toast (Radix):
unread server notifications stack with the newest at the bottom, each can be
dismissed or opened, and a "dismiss all" control appears when several are
unread. The dock and the top-right bell now share one notification store, so
either surface keeps the other in sync.
