<!--
  DOOMFORGE PR FORM — fill every field marked (required). Sections marked
  (required for the final PR) can be left empty on working PRs.
  DoomBot reads this form. PRs with empty required fields or unticked
  declarations are marked "Form incomplete" and cannot be submitted for
  final evaluation. Do not delete the headings or the hidden field markers.
-->

<img src="https://doombot.180dcvitc.org/icon-192.png" width="64" height="64" alt="DoomForge logo">

## 1. Team (required)
- **Team code:** <!-- field:team_code --> 
- **Team name:** <!-- field:team_name --> 
- **GitHub usernames of contributors in this PR:** <!-- field:contributors --> 

## 2. Summary (required)
<!-- field:summary -->
<!-- What does this PR do, in 2–5 sentences? -->

## 3. Issues addressed (required)
<!-- field:issues -->
<!-- List issue numbers, e.g. Closes #3, Fixes #7. Write "none" for a new feature. -->

## 4. How to run (required)
<!-- field:run_steps -->
<!-- Exact commands to install, run and test your change. -->

## 5. Challenge checklist (required)
<!-- field:challenge -->
- **Rainfall trigger (mm/hour × consecutive hours):** 
- **Flood extension (24-hour rainfall threshold and zones), or "none":** 
- **Payout per event / max events per week / season cap per rider:** ₹ / / ₹
- **Weekly gross premium (per zone or city-wide):** 
- **Rider price after Zipkart subsidy (40%, capped at ₹12/week):** 
- **Expected loss per rider:** ₹
- **Expected loss ratio (must be ≤ 65%):** %
- **Expected take-up (must be ≥ 45%):** %
- **1-in-100 season loss (must be ≤ ₹4.0 crore):** ₹
- **Most expensive / cheapest zone price ratio (must be ≤ 2.5×):** 
- [ ] Season modelled as 13 weeks, 1 Oct – 31 Dec 2026

## 6. ElevenLabs integration (required for the final PR)
<!-- field:elevenlabs -->
- **What it does in this product:** 
- **File(s) where it is called:** 
- **Env variable that holds the key:** `ELEVENLABS_API_KEY`

## 7. Design notes (required)
<!-- field:design -->
<!-- Scalability, modularity and security decisions. Why is this the simplest
     solution that works? Note anything you deliberately left out. -->

## 8. Tests (required)
<!-- field:tests -->
<!-- Tests you added or changed and what they cover. -->

## 9. Declarations (all required)
- [ ] No API keys, tokens or secrets are committed; all keys are read from environment variables.
- [ ] I did not delete, skip or weaken existing tests to make them pass.
- [ ] This work was done by our team during DOOMFORGE; any AI tool or external code used is credited above.
- [ ] I understand only ONE PR per team is submitted for final evaluation from the DoomForge dashboard, and that submission is locked.
