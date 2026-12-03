# Lactate Thresholds, Intensity Domains, and Heart Rate Zones
Synthesized from Running Writings (`lt1-lt2-heart-rate-zone-science`, `lt1-lt2-heart-rate-individual-variation`, `runners-guide-to-lt1`, `technical-writeup-reference-range-meta-analysis-for-lt1-and-lt2-as-hrmax-vo2max-and-hrr`, `threshold-cv-vo2max-from-5k`, `improved-threshold-cv-vo2max-calculator`, and `predict-lt1-zone2-from-5k`).

## The Three Physiological Intensity Domains
Across all running speeds, the body exhibits three qualitatively distinct patterns of metabolic response. Two underlying biological boundaries separate them: the first threshold (`T1`, commonly estimated as `LT1`) and maximal metabolic steady-state (`SSmax`, commonly estimated as `LT2`, `MLSS`, or Critical Speed).

| Domain | Boundaries | Blood Lactate | Oxygen Consumption (`VO2`) | Primary Fatigue Drivers |
| --- | --- | --- | --- | --- |
| Easy to moderate ("Zone 2") | Below `LT1` (`T1`) | Indistinguishable from baseline | Rises for `2–3` min, then plateaus; `VO2` scales linearly with speed; running economy is nearly constant | Muscle damage and central fatigue; glycogen lasts `30+` miles at easy pace |
| High-end aerobic ("heavy") | Between `LT1` and `SSmax` (`LT2`) | Elevated (`≥0.5 mM` above baseline) but stable over time | Rises quickly, then drifts up for `5–15` min (`VO2` slow component) before stabilizing higher than predicted; running economy worsens | Localized glycogen depletion (triad junctions), muscle damage, central fatigue, metabolic byproducts; glycogen lasts `~18–22` miles at marathon pace |
| Metabolically unsustainable ("severe") | Above `SSmax` (`LT2`) | Rises continuously without stabilizing | Spirals upward toward `VO2max` without plateauing | Rapid depletion of finite anaerobic energy reserve (`D'`), rising intramuscular acidity, reaching `VO2max`/`HRmax` exhaustion |

### Why Crossing `LT1` Changes Everything
Above `LT1`, working slow-twitch muscle fibers lose contractile efficiency (producing less force per unit ATP). To hold the same running speed, the nervous system recruits additional muscle fibers, including fast-twitch fibers that require more ATP per unit force and rely heavily on glycolysis. That recruitment drives four simultaneous shifts: the `VO2` slow component, worse running economy, elevated-but-stable blood lactate, and a sharp drop in fat oxidation (because lactate inhibits fat oxidation).

## Terminology Disambiguation
Coaches and exercise physiologists often use identical acronyms for opposite thresholds. Confirm which boundary a source means before mapping it to training zones.

| Underlying Phenomenon | Common Coaching Names | Common Physiology Lab Names | Practical Field Heuristic |
| --- | --- | --- | --- |
| First threshold (`T1`) | `LT1`, Aerobic Threshold (`AeT`/`AT`), top of Zone 2 (5-zone) or Zone 1 (3-zone) | `LT1`, "Lactate Threshold" (`LT`), Gas Exchange Threshold (`GET`), Ventilatory Threshold (`VT`/`VT1`), older papers: "Anaerobic Threshold" (`AnT`) | First stage `≥0.5 mM` above baseline lactate (fixed `2.0 mM` is unreliable); roughly RPE `4–5/10` (`13/20` Borg), though RPE alone is noisy |
| Maximal metabolic steady-state (`SSmax`) | `LT2`, Threshold (`T` pace), Anaerobic Threshold (`AnT`), top of Zone 4 (5-zone) or Zone 2 (3-zone) | `LT2`, Lactate Turnpoint (`LTP`), `OBLA`/`OPLA`, Maximal Lactate Steady-State (`MLSS`), Critical Speed (`CS`/`CV`), `VT2`/`RCP` (less valid) | First stage `≥1.5 mM` above baseline lactate (fixed `4.0 mM` is unreliable); `LT2` lab tests estimate `SSmax` within `5–10%`; Critical Speed is the current gold standard |

## Heart Rate Metrics: `HRmax`, `HRrest`, `%HRmax`, and `%HRR`
Heart rate is a surrogate for oxygen consumption (`VO2`), which estimates aerobic metabolic intensity. Absolute heart rate targets (for example, "140 bpm is Zone 2") are meaningless because `HRmax` and `HRrest` vary widely across individuals.

### `HRmax`
- **Age formulas fail.** In `n = 3,320` healthy adults (Nes et al. 2013), age-based percentiles are `50th: 211 - 0.64 * age`, `5th: 193 - 0.64 * age`, `95th: 229 - 0.64 * age` — a 90% margin of error of `±18 bpm`. `220 - age` is even less accurate.
- **How to read `HRmax` from running logs:** take the highest non-artifact heart rate from the final 30 seconds of an all-out race, or from hard `5k`-pace-or-faster intervals lasting at least 3 minutes.
- **Field test protocol (if no recent race exists):** 20 min progressive run + 4 strides with jog rest + `3 × (1 min at 3k effort, 1 min jog)` + `4 min` run as `2 min` controlled mile/1500m effort followed by `2 min` all-out.
- **Longitudinal drift:** `HRmax` decreases by `3–7%` as a runner becomes fitter (due to increased stroke volume and plasma volume) and declines by roughly `0.6 bpm/year` with age.

### `HRrest`
- Measure `HRrest` lying down after 5 minutes of rest (supine `HRrest` is `~7 bpm` lower than seated `HRrest`).
- Individual variation is large even in trained athletes (NCAA 90% range: `45–81 bpm`; full range `35–110 bpm`).

### Why `%HRR` Beats `%HRmax`
`%HRmax` ignores `HRrest`. Heart rate reserve (`HRR`) scales from `HRrest` (`0%`) to `HRmax` (`100%`) and tracks `%VO2max` (technically `%VO2reserve`, which is nearly identical to `%VO2max` in runners with `VO2max > 45 mL/kg/min`) far better than `%HRmax`.

```text
%HRR = 100 * (HR - HRrest) / (HRmax - HRrest)
Target HR = HRrest + (%HRR / 100) * (HRmax - HRrest)
```

## Individual Variation in `LT1` and `LT2` Heart Rates
A random-effects reference-range meta-analysis by John Davis of 25 studies (`n = 412` runners, blood-lactate definitions only, log-normal `log(100 - x)` transformation) quantified how broadly `LT1` and `LT2` heart rates vary across runners, combining true biological variation and lab-to-lab definition variation:

| Threshold | `%HRmax` (90% Range) | `%HRR` (90% Range, via `%VO2max` proxy) | `%HRR` (Weltman 1990 only) |
| --- | --- | --- | --- |
| `LT1` | `69–94% HRmax` | `65–90% HRR` | `70–91% HRR` |
| `LT2` | `80–98% HRmax` | `73–95% HRR` | `79–98% HRR` |

Key implications for analyzing GarminDB heart rate data:
- **1 in 10 runners falls outside these 90% ranges.** Standard Garmin 5-zone or Coros 6-zone cutoffs (such as `70%` and `90% HRmax`) are wrong for a large share of runners.
- **Massive overlap exists between `LT1` and `LT2`.** At `85% HRmax`, one runner can be comfortably below `LT1` while another is above `LT2`.
- **Demographics do not explain the variance.** Meta-regression found age, sex, `VO2max`, and performance tier did not reliably predict where `LT2` sits as a `%VO2max` or `%HRmax` among trained runners (elite Breaking2 marathoners averaged `LT2` at `94% HRmax`).
- **Conservative Zone 2 ceiling:** Without individualized testing, staying below `70% HRmax` or `65% HRR` gives `95%` confidence of running below `LT1` (because the 90% range excludes 5% symmetrically on each tail).
- **Heart rate drift / slow component:** Heart rate drifts upward by up to `10–15%` over `10–20` minutes of continuous running even in cool conditions and even at easy paces where `VO2` is constant. Do not treat a 1-hour HR drift test as a validated `LT1` test; no published research validates it.

## Pace-Based Anchors from Race Performances
Because generic HR zones have wide error bars and frequent lab or critical-speed time trials are impractical, pace percentages anchored to a recent race (especially a `5k`) are more reliable for classifying workout intensity in logs.

From an analysis of 1,394 critical speed fits (792 athletes, `5k` times `14:00–25:00`, later expanded to `~8,600` performances ages `12–80` using spline-based additive quantile regression):

| Training Pace | Rule of Thumb (`%` of `5k` Speed) | Critical Speed Equivalent | Rationale |
| --- | --- | --- | --- |
| Threshold (metabolically stable) | `90%` of `5k` speed (or `85–88%` for sub-threshold / fast continuous) | `CS-` (10th percentile: `90.3%`, 10–90th range `90.3–95.4%`) | `>90%` probability of staying below `SSmax`; running at median `LT2` carries a 50% risk of crossing into unsustainable territory |
| Critical Velocity (`CV`) | `96%` of `5k` speed | `CS` (50th percentile: `95.6%`, 10–90th range `94.2–96.9%`) | Median estimate of the `SSmax` boundary |
| `VO2max` (metabolically unsustainable) | `100%` of `5k` speed (or faster) | `CS+` (90th percentile: `100.0%`, 10–90th range `96.1–100%`) | `>90%` probability of exceeding `SSmax` and driving `VO2` to `VO2max` |

Additional notes:
- No significant sex difference exists in threshold, `CV`, or `VO2max` paces at the same race performance level (`~8,600` performances, `>4,000` women).
- Age can shift threshold, `CV`, and `VO2max` paces by `5–10 sec/mile` at the same performance level.
- `LT1` pace for a well-trained runner is typically roughly `~10%` slower than marathon pace on paper, or predicted with confidence bounds from `5k` -> `CS` -> `LT1` (Hunter et al. 2024 dataset of 23 studies, `n = 487`). Because `LT1` is a gradual transition with estimation uncertainty, easy-run pacing requires staying below a conservative upper pace limit (e.g., 90% confidence below `LT1`).

## Calibrating Individual HR Zones from Historical Logs
If an athlete wants to map their own HR to physiological domains without lab testing:
1. Establish true `HRmax` (hard race finish or `≥3`-min `5k`-or-faster intervals) and supine `HRrest`.
2. Estimate `SSmax` pace from recent race performances (Critical Speed or `90–96%` of `5k` speed).
3. Filter GarminDB for flat, cool (`35–55°F` / `2–13°C`), non-cadence-locked runs (ideally chest-strap) and plot steady-state HR (minutes `5–15` to avoid both warmup lag and late cardiac drift) against speed.
4. Read the HR corresponding to `SSmax` pace from that individual HR-speed curve, and remember to allow for `10–15%` upward HR drift during longer continuous efforts.
