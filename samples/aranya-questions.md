# Test questions for `aranya-solar-cooperative.txt`

Upload the .txt file in the app (Documents), then ask these one by one.
The company is invented, so the model can only answer from the file.

## Should answer (one fact)

| # | Question | Expected answer |
|---|---|---|
| 1 | When was the Aranya Valley Solar Cooperative founded? | 2019 |
| 2 | Who is the chairperson of the cooperative? | Meera Thangaraj |
| 3 | How many solar panels does the plant have? | 3,200 |
| 4 | What is the total capacity of the solar plant? | 1.8 megawatts |
| 5 | How much do members pay per unit of electricity? | 4.20 rupees |
| 6 | How often are the panels cleaned? | every two weeks |
| 7 | What did the cooperative plant as a dust barrier? | 600 neem trees |
| 8 | How long was the plant section shut down after the inverter failure? | 11 days |

## Should answer (needs two facts)

| # | Question | Expected answer |
|---|---|---|
| 9 | How much cheaper per unit is the cooperative's electricity than the state grid's? | 2.90 rupees (7.10 - 4.20). Harder: the model may just quote both prices |
| 10 | Where will the second plant be built and how big will it be? | near Kottai Lake, 1.2 megawatts |

## Should refuse ("The provided passages do not contain the answer.")

| # | Question | Why |
|---|---|---|
| 11 | Who was the chairperson before Meera Thangaraj? | not in the file |
| 12 | What brand of solar panels does the cooperative use? | not in the file |
| 13 | How many employees does the District Rural Bank have? | not in the file |
| 14 | Who won the 2022 football world cup? | off-topic |

## What to look at

- The answer is short and has a citation like `[1]`.
- Refusals return quickly (about 0.3 s) and show "Reader abstained" in the trace.
- Questions 9 and 10 are the hardest. Note what it does there.
