# Performance Models, `VO2max`, Race Prediction, and Physiological Resilience
Synthesized from Running Writings (`critical-speed-guide-for-runners`, `problems-with-critical-speed-and-power-laws`, `vo2max-and-running-performance-correlation`, `race-prediction-assumptions`, `physiological-resilience-for-runners`, `discovery-of-resilience`, and `principles-of-modern-marathon-training`).

## The Four-Factor Model of Endurance Performance
Endurance performance (especially marathon and ultramarathon) is the mathematical product of four independent physiological components:
1. **`VO2max`**: maximum aerobic power output (oxygen extraction per kg body mass per minute). Typical values: `~30 mL/kg/min` in average healthy adults, `50–70` in fit runners, `>70` in elites. Roughly half of athletes reach exhaustion without showing a textbook `VO2` plateau.
2. **`SSmax` (maximal metabolic steady-state)**: highest fraction of `VO2max` sustainable without spiraling metabolic instability (estimated via Critical Speed, `MLSS`, or `LT2`).
3. **Running economy**: oxygen or energy cost to cover a unit of distance (`mL O2/kg/km` or `kcal/mile`). Nearly constant across easy-to-moderate speeds (`<10%` variation), then degrades above `LT1`.
4. **Physiological resilience (durability)**: resistance against the deterioration of `VO2max`, `SSmax`, and running economy over the course of a long effort.

## Critical Speed (`CS`) vs Power Law (Riegel) Models
Two mathematical models dominate race modeling and training pace estimation. Neither is universally valid across all distances.

| Model | Parameters | Valid Window | Strengths | Failure Modes |
| --- | --- | --- | --- | --- |
| Critical Speed (`CS`) | `CS` (steady-state speed ceiling) and `D'` (finite energy reserve above `CS`, expressed as distance) | All-out efforts lasting `2–25` minutes (`~800m` to `5k` for most runners), requiring `3–5` distances | Both parameters are biologically interpretable; predicts steady-state vs unsustainable domains (`CS-`, `CS`, `CS+`); models interval recovery via `D'` half-life; fails in a predictable direction | Overpredicts performance below `2 min` (ignores muscle force-velocity limits) and above `25 min` (implies infinite endurance below `CS`; ignores glycogen depletion, muscle damage, and resilience); does not penalize going out too fast |
| Power Law / Riegel (`s = S * t^(1-F)`) | Speed factor `S` and fatigue factor `F` (classic Riegel fixes `F = 1.06`) | Broader range than `CS` (`~1 min` to `~60 min`) | Better empirical interpolation across distances outside `2–25 min`; mathematically favors even pacing | Parameters `S` and `F` have no biological meaning or units; implies nothing about `SSmax`; cannot model interval recovery; can extrapolate wildly outside fitted distances |

### Race Prediction Assumptions to Watch Out For
- **Two-parameter individualized models (`CS`, Power Law)** assume every input race represents current maximal fitness at that distance. Holding a longer race fixed while entering a faster shorter race creates a "teeter-totter" effect where the predicted marathon or `3200m` time gets *slower* (because the model infers a steeper slowdown ratio). When modeling uniform fitness improvement for one athlete, apply a constant percentage baseline shift rather than updating only one short distance.
- **Single-parameter conversion charts (Daniels VDOT, McMillan)** assume every runner has the same slowdown ratio across distances. They overpredict long races for speed-oriented ("fast-twitch") runners and underpredict long races for endurance-oriented ("slow-twitch") runners.
- **Watch race predictors** inherit these assumptions plus noisy optical HR and uncalibrated `VO2max` estimates. Always validate predictions against actual recent races and specific marathon/half-marathon workouts.

## Interpreting `VO2max` and Sample-Restriction Bias
Avoid repeating the common claim that "`VO2max` is not correlated with running performance."
- In a broad sample (`n = 259` Norwegian military cadets, Aandstad 2021), lab `VO2max` correlated strongly with `3000m` speed (`R = 0.81`, `R² = 0.66`).
- When the exact same dataset is restricted to faster runners (`3k < 11:00`), `R` drops to `0.48` (`R² = 0.23`) purely because restricting the outcome shrinks total variance in the denominator and selects for athletes who overperform their `VO2max` via economy or threshold.
- Even research-grade metabolic carts show `~2%` repeat variability (and up to `15%` accuracy error across systems); watch `VO2max` estimates add HR and GPS noise on top.
- **Better framing:** use **prediction intervals** rather than restricted-sample correlations. For example, a given `VO2max` enables a wide range of race times (determined by `SSmax`, economy, and resilience), while a low `VO2max` puts fast times out of reach. Within one runner's GarminDB history, track `VO2max` only as a rough directional trend alongside actual race paces and pace-at-HR in cool, flat conditions.

## Physiological Resilience (Durability)
Resilience explains why two runners with identical `10k` or half-marathon PRs can differ dramatically in marathon performance.
- **Magnitude of deterioration:** running economy degrades steadily during long, fast efforts. Runners with poor resilience can experience up to a `~10%` increase in metabolic cost (oxygen per km) by the end of a marathon.
- **Three primary mechanisms of late-race economy loss:**
  1. **Eccentric muscle damage**: cumulative fiber damage reduces force production per unit energy. Downhill running accelerates this sharply — `30` minutes of steep downhill running can increase oxygen cost by `4–7%` (a major reason runners fade late on early-downhill courses like Boston or CIM).
  2. **Localized glycogen depletion**: depletion at muscle fiber triad junctions impairs calcium pumping and contractile efficiency even before whole-body glycogen hits zero. Carbohydrate fueling during prolonged efforts helps preserve critical power / `SSmax`.
  3. **Central fatigue**: reduced neural drive from the brain and spinal cord over prolonged duration.
- **How to spot resilience in GarminDB logs:**
  - Compare `5k`/`10k` to half-marathon and marathon conversion ratios across seasons.
  - Inspect late-run pace fade and HR-to-pace decoupling during long runs (`>90` min) and marathons, separating heat/hill effects from true durability loss.
- **What improves resilience:** high overall mileage, hilly workouts (especially controlled downhill exposure), and long runs or long intervals at `90–105%` of marathon pace. Long *easy* runs below `LT1` do not replicate the high-end aerobic fatigue mechanisms (localized glycogen depletion, fast-twitch recruitment) faced late in a marathon.
