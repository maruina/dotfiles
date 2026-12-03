---
name: running-science
description: Ground running log analysis, GarminDB queries, and training reviews in peer-reviewed exercise physiology, biomechanics, and HRV research synthesized from Running Writings (John Davis, PhD) and Marco Altini, PhD. Use when interpreting multi-year running data, heart rate zones, lactate thresholds (LT1, LT2, SSmax), critical speed, VO2max, training load, injury risk, cadence, cadence lock, physiological resilience, HRV, resting heart rate, wearable recovery/sleep scores, or environmental pace adjustments.
---
# Running Science
Ground every interpretation of running data (such as GarminDB exports, GPS activities, heart rate streams, overnight HRV, and race logs) in empirical exercise physiology, biomechanics, and autonomic monitoring rather than watch defaults or running folklore. Claims and quantitative ranges come from John Davis, PhD (`https://runningwritings.com/`) and Marco Altini, PhD (`https://marcoaltini.substack.com/`).

## Non-Negotiable Guardrails
Apply these checks before drawing conclusions from running data:
- **Never estimate `HRmax` from age.** Even modern regression formulas (`211 - 0.64 * age`) have a 90% margin of error of `±18 bpm`, and `220 - age` performs worse. Derive `HRmax` from the last 30 seconds of an all-out race or hard `5k`-pace-or-faster intervals lasting at least 3 minutes. Remember that `HRmax` drops `3–7%` as aerobic fitness improves and declines slowly (`~0.6 bpm/year`) with age.
- **Never trust default watch heart rate zones.** Across 25 studies (`n = 412` runners), `LT1` occurs across `69–94% HRmax` (`65–90% HRR`) and `LT2` occurs across `80–98% HRmax` (`73–95% HRR`) for 90% of runners. One runner's `LT1` heart rate can exceed another runner's `LT2` heart rate. Use `%HRR` over `%HRmax` whenever `HRrest` is known, because `%HRR` tracks `%VO2max` much more closely.
- **Audit optical wrist heart rate for cadence lock before analyzing HR trends.** Wrist photoplethysmography (PPG) suffers from strong arm-swing acceleration noise. When heart rate tracks cadence (`165–185 spm` range) or jumps abruptly mid-run without a pace or grade surge, flag the HR stream as cadence-locked and exclude it from physiological analysis.
- **Separate physiological, biomechanical, and psychological training loads.** Heart-rate-weighted metrics (`TRIMP`, `TSS`, watch load scores) estimate physiological load, not overuse injury risk. Running fast inflicts roughly `4–6x` more tissue damage per mile or kilometer than running slow.
- **Use distance, not duration, as the baseline physiological workload metric.** Because running economy is nearly flat across speeds (under `10%` variation), distance controls for total oxygen consumption and caloric expenditure, whereas duration does not.
- **Track volume separately by intensity domain.** Mitochondrial density scales with total volume regardless of intensity below `100% VO2max`, while mitochondrial respiratory power requires intensity above `90% VO2max`. A single weighted load score hides this split.
- **Check single-run distance spikes, not only weekly mileage.** A prospective study (`n > 5,000`) found sharp increases in the longest single run relative to the longest run in the previous 30 days predicted injury, whereas weekly mileage increases alone did not.
- **Never interpret cadence without speed, and reject the `180 spm` rule.** Speed equals cadence multiplied by stride length, so all runners increase cadence as they run faster. Runners naturally self-select an energetically optimal cadence even under fatigue.
- **Do not treat Garmin RunDynamics or Stryd gait metrics as injury predictors.** Speed and cadence are accurate, but vertical oscillation (`VO`) and ground contact time (`GCT`) miss knee and ankle joint mechanics needed to estimate internal tendon or joint forces accurately.
- **Adjust longitudinal pace comparisons for weather, terrain, and drift.** Heat and humidity amplify perceived fatigue above `55°F` (`13°C`); humidity matters above `65°F` (`18°C`). Headwinds slow pace `2–3x` more than equivalent tailwinds speed it up. Heart rate drifts upward by up to `10–15%` over `10–20` minutes of continuous running even in cool conditions.
- **Separate raw resting physiology from wearable "made-up scores" and sleep estimates.** In GarminDB, prioritize measured overnight `rMSSD` HRV and resting heart rate (`RHR`, Garmin's lowest 30-min average in 24h). Ignore composite scores (Body Battery, Training Readiness, Sleep Score) that mix behavior inputs with physiology outputs, and treat wearable sleep stages and total sleep time as noisy estimates rather than ground truth.
- **Evaluate HRV as "normal is better," not "higher is better."** Judge HRV (`rMSSD` / `ln(rMSSD)`) strictly against the runner's own rolling normal range alongside `RHR` and HRV coefficient of variation (`CV`). Never compare absolute HRV across people, do not use HRV to predict fitness, and check for low energy availability (high HRV + low `RHR`) or parasympathetic saturation (low HRV + unusually low `RHR` with lost `HRV–RR` correlation during high load).

## Multi-Year Log Analysis Workflow (GarminDB)
Follow this order when analyzing multi-year training history:
1. **Audit data quality first.**
   - Separate chest-strap activities from wrist-optical HR activities if sensor metadata exists.
   - Flag runs where `avg_hr` or lap HR tracks `avg_cadence` (cadence lock) or shows impossible spikes on flat easy pace.
   - Check whether `HRrest` and `HRmax` shifted across years because fitness changes alter both.
   - Screen overnight HRV for evening confounders (late/heavy meals, alcohol, travel, illness) and sensor artifacts, and exclude composite wearable scores (Body Battery, Training Readiness, Sleep Score) from physiological conclusions.
2. **Anchor physiology from performances, not watch estimates.**
   - Extract recent maximal races or time trials (`5k`, `10k`, half marathon, marathon) as the primary fitness anchors.
   - Estimate pace anchors from current `5k` fitness (`>90%` of runners land on the intended side of `SSmax`): Threshold (`CS-`) = `90%` of `5k` speed, Critical Speed (`CV`/`CS`) = `96%` of `5k` speed, `VO2max` (`CS+`) = `100%` of `5k` speed.
   - When evaluating easy-run heart rate without lab testing, apply the conservative 95%-confidence ceiling for staying below `LT1`: `<70% HRmax` or `<65% HRR`.
   - When calibrating individual HR zones from logs, plot steady-state HR against pace in cool, flat conditions (after excluding cadence-locked runs and accounting for `10–15%` cardiac drift on longer efforts).
3. **Evaluate training load across three dimensions.**
   - **Physiological load**: weekly/monthly distance plus distance split across the three domains (below `LT1`, `LT1` to `SSmax`, above `SSmax`) and race-specific pace bands (`90–110%` of goal race pace).
   - **Biomechanical load**: volume of fast running (`4–6x` higher tissue damage per km), steep downhill running (eccentric muscle damage), longest single run compared against the trailing 30-day maximum, and weekly run frequency (`<2` runs/week raises injury risk per `1,000 km`).
   - **Psychological load**: hard-session density, race frequency, rigid pace targets, and recovery spacing (modulation).
4. **Assess fitness trajectory, recovery trends, and durability.**
   - Compare race-to-race conversions across years to separate raw speed (`5k`/`10k`) from physiological resilience (how well half-marathon and marathon pace hold up relative to shorter races, and whether late-run pace/HR decouple excessively).
   - Track multi-week resting physiology trends (`ln(rMSSD)` baseline vs normal range, `RHR`, and HRV `CV`) to distinguish positive adaptation (stable or rising HRV, stable/falling `RHR`) from maladaptation or non-functional overreaching (sustained HRV below normal range with rising `RHR` or rising `CV`), remembering that acute (`24–48h`) and chronic responses can point in opposite directions (e.g., training, heat, tapering).
   - Control for heat index (`>55°F` / `13°C`), elevation gain/loss, wind exposure, and altitude before declaring a fitness gain or regression.

## Reference Guides
Read the matching reference file before answering deep questions in that domain:
- `references/thresholds-and-hr-zones.md` — Three intensity domains, `LT1`/`LT2`/`SSmax` terminology, `HRmax`/`HRrest`/`%HRR` formulas, meta-analysis reference ranges (`n = 412`), `5k`-based pace anchors, cardiac drift, and HR-speed calibration.
- `references/hrv-recovery-and-wearables.md` — `rMSSD` physiology, morning vs overnight protocols, Garmin `RHR` definition, personal normal ranges, `HRV`/`RHR`/`CV`/normalized HRV multi-parameter trends, parasympathetic saturation, low energy availability, tapering/heat/psychological stress, and why to ignore composite wearable scores and sleep-stage estimates.
- `references/performance-models-and-resilience.md` — Four-factor endurance model (`VO2max`, `SSmax`, running economy, physiological resilience), Critical Speed (`CS`/`D'`) vs Power Law (Riegel) limits, race prediction assumptions, `VO2max` sample-restriction bias, and mechanisms of late-race fade.
- `references/training-load-and-injury.md` — Physiological vs biomechanical vs psychological load, mileage vs duration, mitochondrial density vs respiratory power, tissue damage (Miner's rule), single-run spikes vs weekly mileage, and Garmin RunDynamics / Stryd PhD findings.
- `references/sensors-cadence-and-environment.md` — Optical HR cadence lock, cadence-speed relationship and the `180 spm` myth, real-world vs lab gait, and quantitative adjustments for heat/humidity, wind, hills, and altitude.
- `references/training-structure-and-workouts.md` — Canova percentage-based training, ladder of support, 3-phase periodization, modulation, interval recovery half-life, and Norwegian sub-threshold principles.
