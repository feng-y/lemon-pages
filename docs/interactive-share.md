# Interactive report sharing

Standard sharing remains the default, including the fixed components-v1 runtime. Explicitly select **交互分享** in the owner share form, or send `mode=interactive` in the authenticated publish form. Both deployed and commit-bound shares use the existing authorization, digest, expiry and revocation machinery (render versions 6 and 7).

The supported input is an owner-reviewed, self-contained HTML prototype with inline scripts/styles and local interaction only. The snapshot is a generated shell with escaped HTML in a sandboxed iframe; no same-origin, forms submission, popups, top-level navigation, or remote resource loads are granted. CSP blocks network fetches and external subresources; arbitrary scripts are not a general-purpose hostile-code execution service. Do not publish secrets or expect persistent state, external APIs or storage. The 512 KiB cap applies to source and escaped snapshot. The shell keeps an explicit owner link and cannot access the authenticated document. Existing versions are not rewritten; old links keep their rendering policy.

Rook V2/V3 are acceptance cases: invite an implementation Bot, choose automatic rounds, send a mention, edit Labels, and in V3 edit Project. CI exercises the real published prototypes through the mocked commit source and WebKit. Anonymous byte verification is not a substitute for this browser acceptance.
