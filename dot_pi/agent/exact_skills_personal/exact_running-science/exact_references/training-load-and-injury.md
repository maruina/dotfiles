# Training Load, Tissue Damage, Injury Risk, and Wearable Gait Metrics
Synthesized from Running Writings (`physiological-training-load-for-runners`, `biomechanical-training-load-for-runners`, `psychological-training-load-for-runners`, `tissue-loading-and-damage-in-running-injuries`, `theories-of-tissue-damage-accumulation`, and `rundynamics-stryd-biomechanical-loads`).

## The Three-Load Framework
"Training load" is not one quantity. Analyze running logs across three distinct loads because each drives different outcomes and responds differently to speed, volume, and recovery:

| Load Type | Biological Target | Primary Outcome | Best Practical Metrics in Logs |
| --- | --- | --- | --- |
| Physiological | Energetic systems (blood, heart, mitochondria, lactate transport, motor cortex) | Fitness adaptation; overtraining if chronically exceeded | Weekly/monthly **distance** (total workload) + distance split by intensity domain (`<LT1`, `LT1–SSmax`, `>SSmax`) or `%` of goal race pace |
| Biomechanical | Load-bearing tissues (bones, tendons, muscles, joint surfaces) | Tissue strengthening vs overuse injury | Step count × speed-weighted intensity (`4–6x` damage/km at fast paces), downhill volume, longest single run vs 30-day max, weekly run frequency |
| Psychological | Central motivation, focus, mental energy | Workout execution, adherence, burnout | Session difficulty (`0–10` scale), density of rigid/precisely paced workouts, race frequency, recovery modulation |

## Physiological Training Load
- **Distance controls total energetic workload; duration does not.** Because running economy (kcal/mile and `O2`/mile) varies by less than `10%` across typical road/track speeds, running `5 km` in `18 min` or `28 min` consumes nearly the same total oxygen and calories. By contrast, `7 hours/week` easy is a much smaller physiological workload than `7 hours/week` fast.
- **No single weighted score (`TRIMP`, `TSS`, watch load) captures all adaptations.** A meta-analysis (`Granata et al.`, `n > 1,200`) showed:
  - **Mitochondrial density** (number/mesh volume of mitochondria, measured via citrate synthase activity) depends on **total workload (volume)**, independent of intensity below `100% VO2max`.
  - **Mitochondrial respiratory power** (aerobic power per gram of mitochondria) requires **high intensity (`>90% VO2max`)**.
- **Use a multivariate view:** track total weekly/monthly distance alongside separate volume buckets for easy running (`<LT1`), high-end aerobic running (`LT1–SSmax`), and race-specific or `>SSmax` work.
- **Diagnosing overtraining:** if physiological load is moderate yet the athlete feels overtrained, investigate non-training stressors (sleep, life stress, fueling/iron, post-viral recovery) and psychological load rather than blaming mileage alone.

## Biomechanical Training Load and Overuse Injury
Overuse injuries are biomechanical, not physiological. High heart rates do not break bones or tendons; high internal tissue forces do.
- **Miner's rule and exponential damage:** every step is a loading cycle on bone, tendon, muscle, and joint surfaces. Cadaver and animal tissue data show an **exponential** relationship between internal tissue stress/strain and damage per cycle. As a result, running fast can inflict **`4–6x` more tissue damage per mile or kilometer** than running easy — far steeper than HR-based `TRIMP` or `TSS` weighting assumes.
- **Three factors control biomechanical load:**
  1. Number of loading cycles (steps/distance).
  2. Internal tissue load per step (driven strongly by speed, hills/downhills, shoes, and gait mechanics).
  3. Structural integrity of the tissue (tendon stiffness, bone density, remodeling capacity).
- **Warm-up and tendon stiffness:** a 10-minute easy run (`~6:10/km`) or `~250`-contact plyometric routine increased tendon blood flow by `~50%` and tendon stiffness by `4–6%` (2022 study, `n = 40`), whereas eccentric heel drops and static stretching did not. Include at least `10` minutes of easy running plus drills/strides before fast sessions.
- **Long-run tendon fatigue:** Achilles tendon stiffness dropped `8.8%` after a `90`-minute run (2018 study) while energy storage stayed constant, implying higher tendon strain (more damage per step) late in long runs. Bone does not appear to soften similarly within a single run; bone stress injuries are driven primarily by total volume and volume of fast running.
- **Single-run distance spikes matter more than weekly mileage spikes:**
  - A prospective study (Aarhus University, `n > 5,000` runners) found **sharp increases in the longest single run relative to the longest run in the past 30 days** predicted injury, whereas weekly mileage increases alone did not. Apply a conservative progression rule (`~10%`) to the **longest single run over a 30-day lookback window**.
  - A prospective Garmin Connect analysis (`n ≈ 7,400` runners) found running **fewer than twice per week** was associated with higher injury risk per `1,000 km` covered (concentrating volume into too few bouts).
- **Fatigue-induced gait changes:** gait changes under fatigue are highly individualized and do not uniformly raise peak tissue loads (fatigued muscles can sometimes produce *lower* peak forces spread over longer contact times).

## Psychological Training Load
- Track overall **workout difficulty (`0–10`)** separately from physiological intensity.
- **Raises psychological load:** long sessions, rigid split/pace targets, repeated high-stakes races, monotonous loops, and strict workout structures.
- **Lowers psychological load (at similar physiological/biomechanical load):** effort-based runs, scenic or varied routes, group runs, and flexible progression or fartlek formats.
- Periodize psychological load across a training block: moderate difficulty early, harder and more structured sessions in the specific phase, followed by regenerative recovery blocks.

## What Garmin RunDynamics and Stryd Data Actually Tell You
John Davis's PhD study (*Predicting Achilles tendon and patellofemoral joint forces during running with consumer-grade wearable sensor data*) synchronized Garmin HRM RunDynamics and Stryd foot-pod data with lab motion capture, force-sensing treadmills, and musculoskeletal simulations across hundreds of thousands of steps:
- **Accuracy of individual metrics:** speed and cadence are very accurate; vertical oscillation (`VO`) and ground contact time (`GCT`) are noisier.
- **Predictive value for internal forces:** models using wearable gait metrics beat a speed-only baseline for Achilles tendon and patellofemoral joint forces, but **replacing wearable metrics with lab-perfect `VO`/`GCT`/cadence did not improve accuracy**.
- **The missing-information bottleneck:** adding knee flexion angle, ankle angle, and vertical ground reaction force significantly improved internal-force predictions. Even at identical speed, cadence, `GCT`, and `VO`, runners occupy a wide space of knee and ankle mechanics.
- **Takeaway for GarminDB analysis:** aside from **speed and cadence**, do not over-interpret Garmin RunDynamics (`VO`, `GCT`, vertical ratio, ground contact balance) or Stryd running power/form metrics as reliable proxies for injury risk or biomechanical load.
