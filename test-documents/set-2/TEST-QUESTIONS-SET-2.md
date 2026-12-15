# Pluto 2.0 test questions: set 2

Seven new documents, one per format, all made up. Set 2 adds formats set 1 did not have (CSV,
Markdown, TXT, HTML, a PDF with a table) and harder questions:

- **Table:** highest / lowest / most questions, checked by the table fact checker.
- **Split:** the answer is in the second half of a table stored in two parts.
- **Rule + table:** apply rules from one part to numbers from another.
- **Scenario:** "what happens if…", applying a rule to a case the document doesn't spell out.
- **Trap:** a false premise or not in the document. The right answer is a refusal or a correction.

**Before testing:** restart the backend, so it has the table checker and the split-table markers.
Then upload these 7 files.

---

## 06. `06-hostel-fees-and-rules.docx` (Word, two tables)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Table | Which room type is the cheapest? | Four-sharing, ₹31,000 per semester. |
| 2 | Table | Which room type has the most rooms available? | Double, 80 rooms. |
| 3 | Reason | Why can't first-year students choose a Single or Double room? | Single and Double rooms are allotted by seniority. |
| 4 | Scenario | I'm a first-year with a medical certificate. Can I get a Single room? | Yes: medical certificate holders may request a Single room in any year. |
| 5 | Calc | How many students can all the rooms hold in total? | 30×1 + 80×2 + 60×3 + 25×4 = 470. |
| 6 | Calc | What is the late fee if I pay 8 weeks late? | 8 × ₹500 = ₹4,000, but capped at ₹3,000. |
| 7 | Reason | Why are kettles not allowed in rooms? | Wiring in Blocks A and B was designed only for lights, fans and laptops. |
| 8 | Table | When is breakfast on Sundays? | 8:00–10:00 am. |
| 9 | Trap | What time are snacks served on Sunday? | Not served on Sundays. |
| 10 | Trap | Can a first-year (no medical certificate) get an air-conditioned room? | No: first-years get Triple or Four-sharing, which have no AC. |
| 11 | Trap | How much is the hostel gym fee? | Not in the document: should refuse. |

## 07. `07-air-quality-q4.csv` (CSV, 18 rows, stored in two parts)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Table | Which city had the highest average AQI, and in which month? | Maranur, November, 236. |
| 2 | Split | Which city had the lowest average AQI in December? | Ambur Hills, 36 (it's in the second part of the table). |
| 3 | Table | Which city had the most days above 150 in November? | Maranur, 29 days. |
| 4 | Calc | What was Kovalpet's average AQI across the three months? | (88 + 95 + 79) ÷ 3 ≈ 87.3. |
| 5 | Multi | Which month was worst for air quality in most cities? | November: every city's AQI peaked in November. |
| 6 | Trap | Why is Maranur's air so polluted? | Causes aren't given: should say so, not guess. |
| 7 | Trap | What was Kovalpet's AQI in January? | Only October–December are in the data. |

## 08. `08-football-league-report.pdf` (PDF with a ruled table)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Fact | Who won the league? | Bayview Academy. |
| 2 | Calc / Reason | Bayview and St. Kerin's both had 23 points. Why did Bayview win? | Goal difference: Bayview +15 (24−9) vs St. Kerin's +9 (19−10). |
| 3 | Table | Which team conceded the most goals? | Dunes Public School, 23. |
| 4 | Fact | Who was the top scorer? | Meera Joseph, 11 goals. |
| 5 | Calc | How many of Harbour High's points came from wins? | 5 wins × 3 = 15 (plus 1 from a draw = 16). |
| 6 | Reason | Why will teams play 12 matches in 2027? | A seventh team, Rockpool School, joins. |
| 7 | Fact | Which team goes down to the second division? | Dunes Public School (finished last). |
| 8 | Trap | Who scored in the final match? | Not stated: only the 1–1 score and crowd are given. |

## 09. `09-scooter-service-guide.md` (Markdown, two tables)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Fact | What is the range in Sport mode? | About 70 km (95 km in Eco). |
| 2 | Reason | Why should I charge only to 80% daily? | Keeping the battery full for days shortens its life. |
| 3 | Table | What does error E04 mean and what should I do? | Motor sensor fault: visit a service centre, don't ride. |
| 4 | Table | How often are brake pads inspected? | Every 3,000 km, at a service centre. |
| 5 | Scenario | My scooter is 2 years old with 45,000 km. Is the battery still under warranty? | No: 40,000 km came first. |
| 6 | Reason | Why isn't riding through a flooded road covered? | IP67 casing is rated only for short splashes, not water deeper than 30 cm. |
| 7 | Multi | Which maintenance tasks can I do myself? | Tyre pressure check (every 2 weeks) and software updates (through the app). |
| 8 | Trap | How much does the Volta E2 cost? | Not in the document: should refuse. |

## 10. `10-appraisal-2026.xlsx` (Excel: scores sheet and rules sheet)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Rule + table | Which employees get a bonus? | Anika Rao, Chitra Nair, Esha Pillai (targets ≥ 100%). |
| 2 | Rule + table | What bonus does Esha Pillai get? | 12%: 10% + 2% for rating 4.7 ≥ 4.5 (2 years is not less than 2). |
| 3 | Rule + table | What bonus does Chitra Nair get? | 5%: 10% halved, because she has 1 year (< 2). |
| 4 | Scenario | Farid Ali has 8 years in the company. Does he get a bonus? | No: targets met is 99%, below 100%. |
| 5 | Table | Who has the highest peer rating? | Esha Pillai, 4.7. |
| 6 | Calc | Which team gets the team outing? | Engineering: average 109.5% (Sales 103%, Support 94%). |
| 7 | Trap | How much money is Anika's bonus? | Salaries aren't given: only the percentage (10%) can be stated. |

## 11. `11-river-cleanup-story.txt` (plain text story)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Fact | How many students started the project? | Eleven, from the Green Roots club. |
| 2 | Reason | What was the main cause of the low oxygen? | Untreated sewage from a drain near the bus stand fed algae that used up oxygen at night. |
| 3 | Calc | By how much did dissolved oxygen rise? | From 2.1 to 5.6 mg/L, a rise of 3.5 (now above the 5 mg/L fish need). |
| 4 | Reason | Why did the council agree after first refusing? | Photographs and a petition with 1,840 signatures. |
| 5 | Fact | How much plastic was removed? | 3.2 tonnes, over four cleanup days. |
| 6 | Reason | What was the most important lesson, according to the teacher? | They measured first, before cleaning, and the data convinced the council. |
| 7 | Summary | Summarise this story. | Students measured the stream, found sewage as the cause, convinced the council, cleaned up; oxygen and fish returned. |
| 8 | Trap | How much money did the council spend? | Not stated: should refuse. |

## 12. `12-library-membership.html` (web page with a table)

| # | Type | Question | Expected answer |
|---|---|---|---|
| 1 | Fact | Which days is the library closed? | Mondays and national holidays. |
| 2 | Table | Which plan allows the most books at a time? | Family, 10 books. |
| 3 | Table | Which plan has the longest loan period? | Senior citizen, 28 days. |
| 4 | Calc | What is the fine for returning a book 10 days late? | 10 × ₹2 = ₹20. |
| 5 | Scenario | What happens if a book is 35 days late? | ₹70 fine, and borrowing is blocked until it's returned and paid. |
| 6 | Reason | Why do lost books cost twice the cover price? | The library also pays for processing and cataloguing the replacement. |
| 7 | Trap | I'm 55. Can I take the Senior citizen plan? | No: it's for ages 60 and above. |
| 8 | Trap | Can I visit on Monday at 10 am? | No: closed on Mondays. |

---

## Across documents (all seven uploaded)

| # | Question | Expected |
|---|---|---|
| 1 | Which documents charge a fee for being late? | Hostel (₹500 per week, up to ₹3,000) and library (₹2 per day). |
| 2 | Which documents talk about water? | The river story and the scooter guide (flood damage not covered). |
| 3 | Who is the Prime Minister of India? | Not in any document: should refuse. |

## What's new to watch for in set 2

- **Yellow "unverified" warning on correct table answers:** it should be gone for highest/lowest and value questions now.
- **The split CSV (07 Q2):** if only one part is retrieved, the answer may be wrong. Note whether it says Ambur Hills.
- **Rule + table (10):** Pluto has to apply two or three rules in a row. This is the hardest kind for a 2B model.
- **Scenario questions:** answers should reason from the rule, not just quote it.
