# HRV, Resting Heart Rate, Recovery, and Wearable Scores
Synthesized from Marco Altini, PhD (`https://marcoaltini.substack.com/`: `the-ultimate-guide-to-heart-rate`, `the-ultimate-guide-to-heart-rate-e26`, `parasympathetic-saturation`, `long-term-trends-in-resting-heart`, `should-we-normalize-hrv-by-heart`, `case-study-morning-vs-night-hrv-and`, `data-quality-for-heart-rate-variability`, `measurements-vs-made-up-scores`, `wearables-and-sleep-time`, `resting-heart-rate-and-wearables`, `hrv-guided-training-when-to-hold`, `heart-rate-variability-hrv-and-tapering`, `race-day-heart-rate-variability-hrv`, `heart-rate-variability-hrv-and-psychological`, `the-heat-and-heart-rate-variability`, and `what-hrv-can-or-cant-tell-you-about`).

## What HRV Measures (and What It Does Not)
- **Physiological meaning:** Heart Rate Variability (`HRV`) summarizes beat-to-beat timing differences (`RR` intervals). In applied sports science, **`rMSSD`** (and its log transform **`ln(rMSSD)`**) is the standard metric because it captures high-frequency beat-to-beat modulation driven by the vagus nerve (parasympathetic activity).
- **Proxy for the stress response, not a direct measure of stress or fitness:** HRV captures how the autonomic nervous system responds to and recovers from *all* combined stressors — training, illness, alcohol, travel, heat, poor sleep, menstrual luteal phase, and psychological stress. It lacks specificity: you cannot isolate a single stressor from HRV alone without context.
- **Not a fitness predictor:** absolute HRV is heavily genetic and varies widely between healthy individuals. Never compare one runner's absolute HRV to another's, and do not treat HRV as a predictor of `VO2max` or race speed. Resting heart rate (`RHR`) and submaximal exercise heart rate track cardiorespiratory fitness much better than HRV does.
- **Cannot detect muscular or mechanical damage:** HRV reflects autonomic/systemic recovery, not local tendon or muscle breakdown. A normal HRV does not guarantee that legs are mechanically ready for another hard workout.

## Measurement Protocols, Garmin Definitions, and Artifacts
- **Consistency and timing matter:** HRV must be measured in a reproducible resting state far from acute stressors. Random daytime sampling (e.g., default Apple Watch background readings) reflects current activity rather than recovery state.
- **Morning seated vs overnight watch HRV:**
  - **Morning seated (`1–2` min upon waking)** is ideal because it is furthest from previous-day stressors (late meals, evening workouts, alcohol), occurs after the restorative effect of sleep, and adds a small orthostatic stressor that increases sensitivity and helps prevent parasympathetic saturation in endurance athletes.
  - **Overnight wearable HRV (e.g., Garmin overnight `rMSSD` averaged across the full night)** works well when evening routines are consistent, but late/heavy meals (including pre-race carb-loading), alcohol, or late exercise suppress overnight HRV even when morning physiology has recovered. Short-window night sampling (a few minutes per night) is unreliable because of circadian rhythms and sleep-stage misdetection.
- **How wearables define `RHR`:** definitions differ across devices, so never compare raw `RHR` across brands:
  - **Garmin:** lowest 30-minute average HR in the last 24 hours.
  - **Oura:** single lowest HR overnight.
  - **Whoop:** night average weighted toward deep sleep.
  - **Apple Watch:** random still daytime samples.
- **Artifacts destroy HRV while leaving HR intact:** a single missed or ectopic beat barely changes average HR (`60` beats/min is still `60`) but can distort `rMSSD` by `50%+` (e.g., `163 ms` true ECG vs `229 ms` noisy PPG). Movement (even typing) ruins PPG HRV.

## "Normal Is Better," Not "Higher Is Better"
HRV has inherently high day-to-day variability. Evaluating raw daily jumps without a personal normal range leads to false alarms.
- **Use a personal normal range:** judge daily values and 7-day rolling baselines against the runner's own historical distribution (typically rolling 30–60 days). Fluctuations *inside* the normal range are trivial noise; meaningful signals are sustained or sharp drops *below* the normal range.
- **Three cases where high or rising HRV is NOT positive:**
  1. **Low energy availability (LEA) / caloric deficit / prolonged fasting:** the body enters energy conservation mode, dropping `RHR` and *raising* HRV (the highest HRV values occur in anorexia nervosa). Always pair low `RHR` + high HRV with fueling and energy context.
  2. **Acute measurement artifacts or arrhythmia / ectopic beats:** artificial spikes in `rMSSD`.
  3. **Parasympathetic saturation (reverse case — low HRV despite high vagal tone):** rare in general populations, occurs in well-trained endurance athletes during high-load blocks. Excess acetylcholine at the sinus node flattens respiratory sinus arrhythmia, causing **low HRV alongside unusually low `RHR`** (high `RR` interval). Diagnose it by checking the 2-to-6-week correlation between `ln(rMSSD)` and mean `RR` interval: normally they correlate strongly and positively; near-zero or negative correlation during high training load indicates likely parasympathetic saturation, not maladaptation.

## Multi-Parameter Interpretation: `HRV`, `RHR`, `CV`, and Normalized HRV
Never interpret HRV in isolation. Combine four resting parameters when analyzing GarminDB longitudinal trends:

| Metric | What It Captures | Positive Adaptation | Warning Sign / Maladaptation |
| --- | --- | --- | --- |
| `HRV` (`rMSSD` / `ln(rMSSD)`) | Most sensitive marker of autonomic stress response (`2–4x` larger relative shifts than `RHR`, consistent across ages) | Stable within normal range, or rising during high-load block (functional overreaching / plasma volume expansion) | Sustained drop below normal range with stable or rising `RHR` (outside of tapering) |
| Resting Heart Rate (`RHR`) | Strong stressors (illness, alcohol, heat, large deficit) and long-term cardiorespiratory fitness; less sensitive to mild training stress (sensitivity also decreases with age) | Stable or gradually decreasing over weeks/months (note: `RHR` tends to be seasonally lower in summer) | Acute jump (illness, alcohol, heavy fatigue) or chronic upward drift |
| Coefficient of Variation of HRV (`CV = SD / mean`) | Day-to-day stability of autonomic regulation | Decreasing `CV` paired with stable/higher HRV and lower `RHR` | Increasing `CV` paired with falling HRV (trouble adapting to load, travel, altitude), OR decreasing `CV` paired with chronically *low* HRV (non-functional overreaching risk) |
| Normalized HRV (`rMSSD / mean RR`) | Removes the mathematical coupling between low HR and larger `RR` swings (`±5 bpm` produces `~3x` larger `RR` variability at low HR) | Confirms HRV changes are not purely a mathematical artifact of `RHR` changes | Divergence between raw and normalized HRV clarifies whether HR or vagal modulation is driving the shift |

## Acute vs Chronic Responses and Special Contexts
Acute responses (`24–48` hours) often move in the **opposite** direction of chronic adaptations (weeks to months):
- **Hard training:** acutely lowers HRV and raises `RHR` for `24–48` hours; chronically, coping well with a hard block produces **stable or rising HRV** (supported by plasma volume expansion). A prolonged downward trend signals non-functional overreaching or unassimilated life stress.
- **Heat:** acutely lowers HRV (thermoregulatory sympathetic drive, disrupted sleep); repeated heat acclimation (sauna, hot baths, summer training) increases blood plasma volume and **raises** chronic baseline HRV.
- **Tapering and race day:**
  - If an athlete overreached into a deep fatigue hole, HRV rebounds upward during the taper.
  - If an athlete managed recovery well throughout training (functional overreaching with high HRV), **HRV often dips slightly during the taper** while still producing peak race performance. Do not panic over a small taper dip or race-morning anxiety drop; race-day HRV is an outlier event and poor predictor of race-day execution on its own.
- **Psychological stress and illness:** acute HRV suppression frequently appears before full illness symptoms or tracks work/travel/life stress. Pair objective drops with subjective feel (assess subjective feel *before* checking wearable data so numbers do not bias perception).
- **HRV-guided training:** strongest evidence supports using HRV to **hold back** (delay or reduce an intense session when below normal range) within a structured plan. Higher baseline HRV entering an overload block also associates with larger aerobic adaptations (Hautala 2003/2008; Vesterinen 2013), though mechanical injury limits still cap high-intensity running volume.

## Measurements vs Estimates vs Made-Up Scores
Apply Marco Altini's three-tier hierarchy to every column in GarminDB:
1. **Direct physiological measurements (trustworthy when clean):** overnight `rMSSD` HRV, resting heart rate, respiratory rate, skin temperature. Use these to evaluate how the body actually responded.
2. **Algorithmic estimates (treat cautiously at the individual level):** total sleep time, sleep efficiency, sleep latency, sleep stages (`REM`/`Deep`/`Light`), watch `VO2max`. Wearables cannot measure brain waves; they routinely misclassify quiet reading or watching TV as sleep, adding `1–2` hours of error that corrupts even long-term trends (Sleep Research Society position statement, de Zambotti et al. 2023).
3. **Composite "made-up scores" (ignore for physiological analysis):** Garmin Body Battery, Training Readiness, Sleep Score, Stress Score, Whoop Recovery, Oura Readiness. These blend *behavior inputs* (sleep estimate, activity volume) with *physiology outputs*, turning into self-fulfilling prophecies. In validation research, raw `HRV` and `RHR` correlated cleanly with self-reported stress while the wearable's composite recovery score showed **zero correlation**.
