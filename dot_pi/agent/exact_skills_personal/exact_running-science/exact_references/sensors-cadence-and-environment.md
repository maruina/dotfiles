# Wearable Sensors, Cadence, Gait, and Environmental Adjustments
Synthesized from Running Writings (`cadence-lock-why-gps-watches-have-hard`, `science-of-cadence`, `gait-analysis-real-world-running`, `heat-humidity-marathon-times`, `are-heat-adjusted-pace-calculations-accurate`, `headwinds-and-tailwinds-in-running`, `why-crosswinds-slow-you-down`, and `calculator-for-altitude-adjustments`).

## Optical Wrist Heart Rate and Cadence Lock
Wrist GPS watches use photoplethysmography (PPG — green LEDs measuring blood-volume light absorption). During running, arm swing and vertical torso bounce create strong periodic acceleration signals at the wrist that overpower the small optical heart-rate signal.
- **What cadence lock is:** the watch's signal-processing algorithm locks onto step frequency (cadence, typically `165–185 spm`) instead of pulse frequency.
- **When it is worst:** during fast running (stronger wrist acceleration) and when true heart rate approaches cadence (the two frequencies overlap).
- **How to detect cadence lock in GarminDB:**
  - Compare `avg_hr` and per-second/per-lap HR streams against `avg_cadence` (note: Garmin sometimes stores half-cadence in strides/min; double it to steps/min before comparing to bpm).
  - Flag activities where HR jumps abruptly mid-run on flat/steady pace and then moves in lockstep with cadence.
- **Data hygiene rule:** treat chest-strap (ECG) HR as reliable and wrist-optical HR as suspect until screened for cadence lock.

## Science of Cadence and Real-World Gait
- **Mathematical identity:** `Speed = Cadence × Stride Length`. Stride length at a given speed is cadence in disguise; you cannot change one without changing the other.
- **Never evaluate cadence without speed.** All runners increase both cadence and stride length as speed increases, though individuals vary widely in baseline cadence at a given speed and whether they rely more on cadence or stride length to accelerate.
- **Debunking `180 spm`:** the `180 spm` myth came from an offhand observation of Olympic runners racing at fast speeds (`<4:20/km` or `<7:00/mi`). Few runners naturally hit `180 spm` at easy paces.
- **Self-selected cadence is energetically optimal:** experimentally forcing a `±10%` cadence change worsens running economy (increases `VO2`). Even when cadence drops late in a fatiguing half marathon at constant speed, forcing cadence back up to the "fresh" value *worsens* economy (Hunter & Smith 2007). Note that in race logs, the most common reason cadence drops late is simply that the runner slowed down.
- **Injury exception:** lower-than-average cadence at usual training pace shows weak evidence as an injury risk factor (fewer steps with higher peak load per step). Cadence retraining (`+5–10%` above natural easy-run cadence, **not** at race pace) is only warranted for chronically injured runners (Achilles, knee, shin) — not for healthy runners chasing `180 spm`.
- **Lab vs real-world gait:** most runners move differently outdoors than on a lab treadmill; always prefer real-world longitudinal data over one-off lab snapshots, while keeping RunDynamics limitations in mind.

## Environmental Adjustments for Longitudinal Comparisons
Never compare paces across seasons or courses without adjusting for heat, wind, hills, and altitude.

### Heat and Humidity (Marathon / Long High-End Aerobic Efforts)
From an empirical analysis of `3,891` marathon performances across `754` races (Mantzios 2022 open dataset, re-analyzed with log-speed mixed models):
- **Optimal temperature:** `48°F` (`9°C`) with low humidity; `35–55°F` (`2–13°C`) is statistically indistinguishable from ideal (`0%` adjustment).
- **Asymmetry:** slightly too cold hurts far less than slightly too hot.
- **Humidity threshold:** humidity has negligible impact below `65°F` (`18°C`) air temperature; above `65°F`, heat and humidity interact **multiplicatively** (severe hot+humid conditions slow marathon pace by up to `~8%`, over `15` minutes for a 3:00 marathoner).
- **Mechanism:** heat is an additional central-fatigue amplifier, not a simple increase in `VO2` cost. Runners slow down in the heat *before* core temperature exceeds cool-race levels.
- **Scope & caveats:** applies to marathon and long marathon-like workouts; shorter races (`5k`/`10k`) experience smaller percentage slowdowns. Individual heat tolerance and heat acclimatization cause wide person-to-person scatter.

| Heat Index ("Feels Like") | `°C` | Approximate Slowdown vs Ideal (`35–55°F`) | Example: `5:00/km` Equivalent | Example: `7:00/mi` Equivalent |
| --- | --- | --- | --- | --- |
| `25°F` | `-4°C` | `~0.8%` | `5:02/km` | `7:03/mi` |
| `35–55°F` | `2–13°C` | `0.0%` (ideal) | `5:00/km` | `7:00/mi` |
| `60°F` | `16°C` | `~0.5%` | `5:02/km` | `7:02/mi` |
| `65°F` | `18°C` | `~1.0%` | `5:03/km` | `7:04/mi` |
| `70°F` | `21°C` | `~1.7%` | `5:05/km` | `7:07/mi` |
| `75°F` | `24°C` | `~2.4%` | `5:07/km` | `7:10/mi` |
| `80°F` | `27°C` | `~3.1%` | `5:09/km` | `7:13/mi` |
| `85°F` | `29°C` | `~3.8%` | `5:11/km` | `7:16/mi` |
| `90°F` | `32°C` | `~4.6%` | `5:14/km` | `7:19/mi` |
| `95°F` | `35°C` | `~5.4%` | `5:16/km` | `7:23/mi` |
| `100°F` | `38°C` | `~6.2%` | `5:19/km` | `7:26/mi` |
| `105°F` | `41°C` | `~7.0%` | `5:21/km` | `7:29/mi` |

*(Below `65°F` / `18°C`, use air temperature and ignore humidity.)*

### Wind (Headwinds, Tailwinds, and Crosswinds)
- **Asymmetry (`v²` drag law):** at equal effort, a headwind slows pace **`2–3x` more** than an identical tailwind speeds it up. Out-and-back runs on windy days always average slower than calm days.
- **Crosswinds also slow you down:** because aerodynamic drag scales nonlinearly with the vector magnitude of relative airflow, a pure 90-degree lateral crosswind still increases backward drag relative to still air.
- **Pace vs metabolic scaling:** headwinds impose a larger *metabolic* cost at faster speeds, but because of speed-to-pace math, the *pace* penalty in seconds per km/mile is larger at slower paces.
- **Terrain shielding:** dense urban areas reduce actual runner-level wind to `<50%` of weather-station wind speed; open beaches, lakesides, or flat fields expose the runner to nearly `100%` of nominal wind.

### Hills and Altitude
- **Hills:** use Grade-Adjusted Pace (`GAP`) to compare metabolic effort on hilly routes, but remember that steep downhills impose heavy eccentric muscle damage (`+4–7%` oxygen cost after `30` min steep downhill) that `GAP` alone does not capture.
- **Altitude:** performance penalty grows nonlinearly with elevation (matching the nonlinear drop in `VO2max`) and affects longer aerobic events more until reaching an aerobic saturation point (`>95%` aerobic energy). Living at altitude provides an acclimation discount that is modest at `~3,000 ft` (`900 m`) but substantial at `~7,000 ft` (`2,100 m`).
