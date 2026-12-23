---
name: capture-evidence
description: Capture screenshots or a screen recording of this app to reproduce a bug or verify a fix. Use before and after any change that affects behaviour or UI.
---

Follow the Evidence section of AGENTS.md.

1. Write a scenario module outside the tracked files that performs the steps of the issue.
2. Run it on the unfixed code: npm run capture -- <outDir>/before <scenario.mjs> --video
3. Apply the fix and run the same scenario into <outDir>/after.
4. Open the images and check that they show the difference. Report what you saw, including any errors the script printed.
