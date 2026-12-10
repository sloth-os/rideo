# LLM/VLM-as-a-judge reliability, and how a maker can hit a rubric on the first output without gaming it

Scope: (a) how reliable LLM/VLM judges are when they score creative and visual work on 0-10 rubrics (run-to-run variance, position/verbosity/self-preference biases, aggregation, calibration with anchors and examples); (b) what the maker side can do to raise judged quality on the first output without changing the judge. Sources date from 2023 to 2026, with a few foundational 2022 papers marked as such. Rideo context comes from the local design docs. Those docs say the scores of the same build and brief differ by up to a point between runs, and that each table cell is one run's first round ([Rideo docs/design/first-pass.md](../../docs/design/first-pass.md)).

## KQ1. How noisy are single LLM-judge scores on 0-10 creative rubrics, and how should a team measure improvements before concluding a change helps?

### Takeaway
A single judge score is a noisy sample. Repeated runs of the same judge on the same input agree only moderately (Krippendorff's α of 0.27-0.56 on MT-Bench preferences). Temperature 0 does not remove the noise, and fine-grained 0-10 multi-attribute rubrics add skew, anchoring between dimensions, and blurring of criteria. VLM judges are weaker still at absolute scoring. A ±0.5-1 point spread between runs of the same build is therefore normal, so a change should be accepted only after a paired comparison over several briefs and several runs, with error bars. Averaging several judge samples, or using the probabilities of the score tokens, removes the judge's share of the noise cheaply.

### Cited Findings
**Run-to-run (self-)inconsistency**
- Rating Roulette (Haldar & Hockenmaier, Findings of EMNLP 2025): three judges, three identical runs each at temperature 0.6. Krippendorff's α across runs on MT-Bench was 0.265 for Llama-3.1-70B, 0.507 for DeepSeek-R1-Distill-Qwen and 0.563 for Qwen3-32B. On SummaC it was 0.33, 0.63 and 0.79. Qwen3, the most consistent judge, gave the same MT-Bench verdict in all three runs on only 61.3% of items. Running 5-10 runs instead of 3 did not change α, and few-shot or CoT prompting did not improve self-consistency (Qwen3 0.7883 → 0.78). — [Rating Roulette](https://arxiv.org/html/2510.27106)
- Same paper: a majority vote over 3 sampled runs beat the single-run mean by 1.2-2.5 balanced-accuracy points against human labels. Deterministic (no-sampling) decoding scored 0.2-0.7 points below the single-run mean. The authors recommend aggregating sampled runs over forcing determinism, and reporting self-reliability alongside human agreement. The human-human ceiling is also low: on MT-Bench, human-human α was 0.478 even though raw accuracy was 0.827, so raw accuracy overstates agreement. — [Rating Roulette](https://arxiv.org/html/2510.27106)
- "Safer or Luckier?" (2025): judge reruns at temperature 0 diverged enough to flip which completion was preferred. GPT-4 Turbo showed the largest vote swing, about 5.7%, and the authors advise averaging over repeated runs (from a search summary of the paper). — [arXiv 2503.09347](https://arxiv.org/pdf/2503.09347)
- Stureborg et al. (May 2024) found the following in LLM evaluators:
  - "low 'inter-sample' agreement"
  - "skewed and biased distributions of ratings"
  - "anchoring effects for multi-attribute judgments"
  - familiarity bias (a preference for lower-perplexity text)
  - sensitivity to prompt differences that don't matter to humans.

  — [LLMs are Inconsistent and Biased Evaluators](https://arxiv.org/abs/2405.01724)
- Yamauchi, Yano & Oyamada (June 2025; GEM 2026) report that "evaluation criteria are critical for reliability" and that "non-deterministic sampling improves alignment with human preferences over deterministic evaluation". They also found that "CoT reasoning offers minimal gains when clear evaluation criteria are present." — [Empirical Study of LLM-as-a-Judge](https://arxiv.org/abs/2506.13639)
- A 2026 preprint scores each response three times per judge and averages the scores. It tracks the share of responses whose three integer scores all match, and it warns that stable scores need not agree with humans. — [When Consistency Does Not Mean Reliability](https://arxiv.org/pdf/2609.13824)
- Informal practitioner reports: an MLflow guide suggests at least 3 replicate runs at a fixed temperature, and a DEV write-up found identical scores across 5 reruns for only 36% of items. Neither is peer-reviewed. — [MLflow](https://mlflow.org/articles/judge-consistency-llm/); [DEV](https://dev.to/izdravkov/an-honest-look-at-llm-as-a-judge-23ej)

**Using the score distribution instead of one sampled number**
- G-Eval (Liu et al., EMNLP 2023) computes the score as Σ p(sᵢ)·sᵢ over the allowed scores. GPT-4 did not expose logprobs at the time, so the authors sampled n=20 completions at temperature 1, top_p 1 to estimate the probabilities. Probability weighting raised SummEval Spearman from 0.502 to 0.514 (coherence 0.582, consistency 0.507, fluency 0.455, relevance 0.547). — [G-Eval](https://ar5iv.labs.arxiv.org/html/2303.16634)
- Wang, Zhang & Choi (Findings of EMNLP 2025): the mean of the judge's score distribution beat the mode (greedy decoding) in every setting tested (pointwise, pairwise, listwise). CoT "can collapse the spread of the judgment distribution, often harming performance", and risk-averse aggregation often helped. — [Improving LLM-as-a-Judge Inference with the Judgment Distribution](https://arxiv.org/abs/2503.03064)
- Chiang & Lee (Findings of EMNLP 2023) found that forcing a numeric-only rating is "suboptimal" and that G-Eval's auto-CoT "does not always" help. Asking the LLM "to explain its own ratings consistently improves the correlation" with humans. — [A Closer Look into Automatic Evaluation Using LLMs](https://arxiv.org/abs/2310.05657)

**Position, verbosity and self-preference biases**
- MT-Bench (Zheng et al., NeurIPS 2023 Datasets & Benchmarks track) gives these figures. Note the scale: the self-preference bumps are of the same size as the effects Rideo is trying to measure.

  | Bias | GPT-4 | Claude-v1 | GPT-3.5 | Notes |
  |---|---|---|---|---|
  | Position consistency (same verdict with the two answers swapped) | 65.0% | 23.8% | 46.2% | Few-shot raised GPT-4 to 77.5%, at about 4× the cost per call |
  | "Repetitive list" verbosity attack (failure rate) | 8.7% | 91.3% | 91.3% | |
  | Self-preference (extra win rate for its own answers) | +10% | +25% | none | Authors call the evidence limited |

  Mitigation used in the paper: judge twice with the order swapped, and count a win only if both orders agree. — [MT-Bench paper](https://ar5iv.labs.arxiv.org/html/2306.05685)
- Same paper: GPT-4 agreed with humans 66% of the time with ties and 85% without. Human-human agreement was 63% and 81%. Single-answer grading "may be unable to discern subtle differences between specific pairs", and absolute scores can shift more than pairwise results when the judge model changes. — [MT-Bench paper](https://ar5iv.labs.arxiv.org/html/2306.05685)
- Wang et al. (May 2023; ACL 2024): just changing the order of answers let Vicuna-13B beat ChatGPT on 66 of 80 queries with ChatGPT as the judge. They propose Multiple Evidence Calibration and Balanced Position Calibration as fixes. — [LLMs are not Fair Evaluators](https://arxiv.org/abs/2305.17926)
- Self-preference:
  - Panickssery et al. (NeurIPS 2024): a model's ability to recognise its own outputs correlates linearly with how strongly it favours them. — [LLM Evaluators Recognize and Favor Their Own Generations](https://arxiv.org/abs/2404.13076)
  - Wataoka et al. (Oct 2024): GPT-4 shows significant self-preference, and judges rate lower-perplexity outputs higher than humans do, whether or not they wrote them. — [Self-Preference Bias in LLM-as-a-Judge](https://arxiv.org/abs/2410.21819)
- Length bias is large enough to matter: length-controlled AlpacaEval raised its Spearman correlation with Chatbot Arena from 0.94 to 0.98 (Dubois et al., Apr 2024). — [Length-Controlled AlpacaEval](https://arxiv.org/abs/2404.04475)
- Hu et al. (ACL 2024) found that LLM evaluators confuse NLG quality criteria, GPT-4 included. Their ratings for different aspects correlate with each other more than human ratings do. — [Are LLM-based Evaluators Confusing NLG Quality Criteria?](https://arxiv.org/html/2402.12055v2)
- LLMBar (Zeng et al., ICLR 2024): judges often prefer an output with "superficially appealing" qualities (e.g., a more engaging tone) over one that actually follows the instruction, and even the best evaluator/prompt combinations leave "substantial room for improvement". — [LLMBar](https://arxiv.org/abs/2310.07641)
- JudgeBench (Tan et al., ICLR 2025): on hard response pairs, strong judges such as GPT-4o do only slightly better than random guessing. — [JudgeBench](https://arxiv.org/abs/2410.12784)

**Creative writing specifically**
- "Art or Artifice?" (Chakrabarty et al., CHI 2024): LLM-written stories passed 3-10× fewer Torrance-style creativity tests (TTCW) than professional stories. When LLMs themselves were used as TTCW assessors, none correlated positively with the expert judgments. — [Art or Artifice](https://arxiv.org/abs/2309.14556)
- LitBench (Fein et al., July 2025): the best off-the-shelf judge, Claude-3.7-Sonnet, matched human preferences on creative-writing pairs 73% of the time. Trained Bradley-Terry and generative reward models reached 78%. — [LitBench](https://arxiv.org/abs/2507.00769)
- AI-Slop to AI-Polish (Chakrabarty, Laban & Wu; Apr 2025, v3 Aug 2025) built a Writing Quality benchmark of 4,729 preference judgments. Most strong baselines, reasoning LLMs included, "barely outperform random", while their trained WQRM model reached 74%. — [AI-Slop to AI-Polish](https://arxiv.org/abs/2504.07532)
- G-Eval rated GPT-3.5 summaries above human-written ones even when humans preferred the human text. The authors warn that using such a judge as a reward could be self-reinforcing. — [G-Eval](https://ar5iv.labs.arxiv.org/html/2303.16634)

**VLM judges for images and video**
- MLLM-as-a-Judge (Chen et al., ICML 2024): MLLM judges are close to humans on pairwise comparisons, but diverge noticeably on scoring and batch ranking. They also show biases, hallucinated judgments and inconsistency, GPT-4V included. — [MLLM-as-a-Judge](https://arxiv.org/pdf/2402.04788)
- GenAI-Arena (Jiang et al., NeurIPS 2024): "even the best model GPT-4o only achieves an average accuracy of 49.19" at predicting human votes across image generation, image editing and video generation. — [GenAI Arena](https://arxiv.org/abs/2406.04485)
- VideoScore (He et al., EMNLP 2024) is a trained judge built on 37.6K human-rated videos from 11 generators. It reached a Spearman of 77.1 with humans on VideoFeedback-test, against 23.1 for a GPT-4o prompting baseline (figures from the model card). — [VideoScore model card](https://huggingface.co/TIGER-Lab/VideoScore); [paper](https://arxiv.org/abs/2406.15252)
- VIEScore (Ku et al., ACL 2024): with GPT-4o as judge it reaches a Spearman of 0.4 with humans on conditional image synthesis, against 0.45 human-to-human. It "struggles in editing tasks", and open-source MLLMs are "significantly weaker". — [VIEScore](https://arxiv.org/abs/2312.14867)
- MJ-Bench (Chen et al., July 2024): VLM judges gave more accurate and stable feedback on natural-language Likert scales than on numerical scales. Small CLIP-based scorers beat open VLMs on text-image alignment and image quality. — [MJ-Bench](https://arxiv.org/abs/2407.04842)
- VBench-2.0 (Zheng et al., Mar 2025) does not trust one generalist judge. Each dimension (human fidelity, controllability, creativity, physics, commonsense) pairs generalist VLMs/LLMs with specialist detectors, including anomaly detection, and the results are validated against a large set of human annotations. — [VBench-2.0](https://arxiv.org/abs/2503.21755)

**Scale granularity, anchors and examples**
- Databricks (Leng, Uhlenhuth & Polyzotis, 12 Sept 2023): GPT-4 matched human grades in more than 80% of cases on a 0-3 scale and was within one point in more than 95%. They recommend coarse 0-3 or 1-5 scales over 0-10 or 0-100 for two reasons: graders cannot hold a stable standard at fine granularity, and no rubric can explain 5.1 vs 5.6. One example per score level made GPT-3.5 markedly more consistent but made no clear difference for GPT-4. — [Databricks: Best Practices for LLM Evaluation of RAG Applications](https://www.databricks.com/blog/LLM-auto-eval-best-practices-RAG)
- Husain & Shankar's evals FAQ (page dated 18 Sept 2026) argues for binary pass/fail per failure mode:
  - "the difference between adjacent points (like 3 vs 4) is subjective and inconsistent", and scales need larger samples before differences become statistically detectable.
  - Validate the judge against 100-200 expert labels per failure mode, split roughly 10-20% train, 40-45% dev, rest test, with 30-50 pass and 30-50 fail examples in each of dev and test. Measure true-positive and true-negative rates (TPR/TNR).
  - Use one focused judge per failure type, and avoid "complicated weighted scores".

  — [Hamel Husain & Shreya Shankar, AI Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- Prometheus (Kim et al., Oct 2023; ICLR 2024) anchors the judge with a customized score rubric plus a reference answer in its input. An open 13B judge reached a Pearson of 0.897 with humans across 45 custom rubrics, on par with GPT-4 (0.882). — [Prometheus](https://arxiv.org/abs/2310.08491)
- TICK (Cook et al., Oct 2024) turns each instruction into yes/no checks. These checklists raised the judge's exact agreement with human preferences from 46.4% to 52.2% compared with direct scoring, and raised agreement between human annotators on WildBench from 0.194 to 0.256. — [TICK](https://arxiv.org/abs/2410.03608v1)
- Rubrics as Rewards (Gunjal et al., Scale AI, July 2025): rubric guidance improved judge preference accuracy at every judge size, with the largest gains for small judges, and reduced variance across judge sizes. Instance-specific rubrics beat generic ones. — [Rubrics as Rewards](https://arxiv.org/html/2507.17746v2)
- Panel judging (PoLL; Verga et al., Apr 2024): a panel of smaller judges from different model families beat a single large judge, showed less intra-model bias, and cost more than 7× less. — [Replacing Judges with Juries](https://arxiv.org/abs/2404.18796)

**Statistics for deciding whether a change helped**
- Anthropic, "A statistical approach to model evaluations" (19 Nov 2024; paper arXiv 2411.00640) makes five recommendations:
  1. Report the standard error of the mean and a 95% CI (±1.96 SE) with every score.
  2. Cluster standard errors when items share a source; clustered SEs on popular evals "can be over three times as large as naive standard errors".
  3. Reduce within-item variance by resampling each item several times and averaging (the law of total variance), or by using next-token probabilities.
  4. Compare models with paired differences on the same items. Per-item correlations of 0.3-0.7 make this a "free" variance reduction.
  5. Use power analysis to choose the number of items and resamples before running.

  — [Anthropic research](https://www.anthropic.com/research/statistical-approach-to-model-evals); [paper](https://arxiv.org/abs/2411.00640)

### Inferences
- **Split Rideo's ±1 into judge noise and maker noise before changing anything.** Re-judge one saved screenplay or storyboard 5-10 times with a fresh context to get the judge's variance, and compare it with the spread across regenerated drafts. The observed variance equals the maker variance plus the judge variance divided by k, where k is the number of judge samples averaged per artifact. If judge noise dominates, averaging k=3-5 samples or probability-weighting the score is the cheapest fix (Rating Roulette, G-Eval, Wang/Zhang/Choi, Anthropic). If maker noise dominates, more runs and more briefs are needed, and best-of-N on the maker side becomes attractive (KQ5).
- **Rough size of the noise.** The expected range of n normal draws is about 1.13σ for n=2, 1.69σ for n=3, 2.06σ for n=4 and 2.33σ for n=5. A spread of up to 1 point between runs therefore implies a per-run standard deviation of roughly 0.45-0.9, depending on how many runs produced that spread.
- **How many runs.** Standard two-sample power at α=0.05 and 80% power needs about 15.7·σ²/δ² runs per build. With σ=0.5:

  | Effect to detect (δ) | Runs per build |
  |---|---|
  | 1.0 point | about 4 |
  | 0.5 point | about 16 |
  | 0.3 point | about 44 |

  Pairing both builds on the same briefs and seeds cuts this by a factor of (1−ρ), where ρ is the per-brief correlation. Two briefs (riding and kite) are too few to generalise. Treat the brief as the cluster, and build a fixed panel of about 6-10 briefs with at least 3 runs per brief per build. A single first-round run per build cannot separate a 0.3-0.5 change from noise.
- **Decision rule.** Accept a change only when the paired mean difference's 95% CI excludes 0 and no dimension falls significantly. Report the pass rate at 8 with a binomial (Wilson) CI alongside the mean.
- **The "every dimension ≥ 8" gate is mostly a noise gate near the bar.** Assume independent dimensions with per-run σ=0.5:
  - True mean 8.3 on each of 6 dimensions: each passes about 73% of the time, and all six about 15%.
  - True mean 8.5: all six pass about 35% of the time.
  - True mean 9.0: all six pass about 87% of the time.

  Correlated dimensions (halo/anchoring) raise these figures, but the minimum is still pulled down by whichever dimension draws low. Gate on the mean of k judge samples per dimension, or re-judge borderline results, rather than on one draw.
- **Retrying review until it passes is best-of-N on judge noise.** Scores that pass after retries overstate true quality (the winner's curse, KQ5). The first-round score that Rideo already tracks is the right metric for maker improvements.
- **Expect absolute 0-10 scores to be less reliable than pairwise or binary judgments**, especially from VLMs (MT-Bench, MLLM-as-a-Judge, MJ-Bench, Databricks, Husain/Shankar). For maker A/B tests, a pairwise comparison with the order swapped (new build vs old build output) is a more sensitive and cheaper signal than the difference of two absolute scores.
- **Self-preference risk.** If the writer and the reviewer are the same model family, expect a modest bias toward the writer's own style and toward low-perplexity text (Panickssery, Wataoka, G-Eval). Judge-only gains should be spot-checked against a different-family judge or a human.

### Gaps
- No published run-to-run variance figures were found for long-input (multi-thousand-token) screenplay or storyboard rubrics on 0-10 scales. The best numbers come from summarization, MT-Bench and essay tasks.
- No study was found that measures VLM judges' run-to-run variance on generated video scored with 0-10 rubrics.
- No source gives a universal number of judge samples. Rating Roulette used 3, G-Eval used 20 to estimate probabilities, and Anthropic recommends power analysis.
- HealthBench's grader validation and weighting details could not be verified: the OpenAI page returned 403 and the arXiv abstract omits them.

## KQ2. Which maker-side techniques improve judged quality on the first output?

### Takeaway
The best-supported first-output techniques are, in order:
1. **Plan first.** Detailed outlines or specialised planning agents before the prose (DOC, Agents' Room, STORM, Dramatron).
2. **Instance-specific checklists from the brief and rubric**, used to generate, self-check and select (TICK, DeCRIM; RaR and the checklist-reward work at training time).
3. **Edit-based polishing aimed at known weaknesses** (LAMP taxonomy, WQRM).

Putting the judge's criteria into the writer prompt helps only when the priority order is explicit. Rideo's own fp1 writer, told only what the video model cannot film, dropped brief events. Evidence that maker-side exemplars raise LLM-judged creative scores is thin.

### Cited Findings
- **Plan-then-write:**
  - DOC (Yang et al., ACL 2023) uses a detailed outliner plus a controller that steers each passage to the outline. Against Re3 in human evaluation it gained "plot coherence (22.5% absolute gain), outline relevance (28.2%), and interestingness (20.7%)". — [DOC](https://arxiv.org/abs/2212.10077)
  - Agents' Room (Huot et al., ICLR 2025) "decomposes narrative writing into subtasks tackled by specialized agents". Expert evaluators preferred its stories over baseline systems. — [Agents' Room](https://arxiv.org/abs/2410.02603)
  - STORM (Shao et al., NAACL 2024) writes from an outline built during a research step. Compared with an outline-driven retrieval baseline, more of its articles were judged organized (+25% absolute) and broad in coverage (+10%). — [STORM](https://arxiv.org/abs/2402.14207)
  - Dramatron (Mirowski et al., CHI 2023; preprint 2022) generates scripts hierarchically by prompt chaining: title, characters, story beats, location descriptions, then dialogue. It was studied with 15 theatre and film professionals. — [Dramatron](https://arxiv.org/abs/2209.14958)
- **Checklists derived from the request:**
  - TICK/STICK (Cook et al., Oct 2024): self-refinement against the model's own yes/no checklist gained 7.8 points absolute on LiveBench reasoning, and best-of-N selection by checklist gained 6.3 points on WildBench (the authors' numbers). — [TICK](https://arxiv.org/abs/2410.03608v1)
  - DeCRIM (Ferraz et al., Oct 2024) found that GPT-4 fails at least one constraint on more than 21% of real user instructions. Its loop lists the instruction's constraints, has a critic find the unmet ones, and refines until all are met or a cap is reached. That raised Mistral by 7.3% on RealInstruct and 8.0% on IFEval, even with weak feedback. — [DeCRIM](https://arxiv.org/pdf/2410.06458)
- **Rubrics as targets (training-time evidence):**
  - RaR (July 2025): rubric-based rewards beat Likert-judge rewards by up to 31% relative on HealthBench and 7% on GPQA-Diamond. Rubrics guided by a reference answer outperformed reference-free ones (35.9% vs 32.0%). — [Rubrics as Rewards](https://arxiv.org/html/2507.17746v2)
  - "Checklists Are Better Than Reward Models for Aligning Language Models" (Viswanathan et al., July 2025) argues the same for instruction-specific checklists as training feedback (title claim; numbers not verified here). — [arXiv 2507.18624](https://arxiv.org/abs/2507.18624)
- **Edit-based polishing aimed at known weaknesses:**
  - "Can AI writing be salvaged?" (Chakrabarty, Laban & Wu, CHI 2025): professional writers converged on a 7-category taxonomy of AI-prose problems (e.g., clichés, unnecessary exposition) and edited 1,057 paragraphs (the LAMP dataset). The models tested (GPT-4o, Claude-3.5-Sonnet, Llama-3.1-70B) share these weaknesses. Automated edits "show promise", but experts still preferred expert edits. — [Can AI writing be salvaged?](https://arxiv.org/abs/2409.14509)
  - AI-Slop to AI-Polish: experts preferred drafts whose rewrites were ranked and selected by WQRM 66% of the time, and 72.2% when the reward gap exceeded one point. — [AI-Slop to AI-Polish](https://arxiv.org/abs/2504.07532)
- **Generic critique-and-revise:** Self-Refine (Madaan et al., NeurIPS 2023) improved outputs by "~20% absolute on average" over single-pass generation across 7 tasks with GPT-3.5, ChatGPT and GPT-4. Its outputs were preferred by humans and automatic metrics. See KQ3 for when this fails. — [Self-Refine](https://arxiv.org/abs/2303.17651)
- **Exemplars and anchors (mostly judge-side evidence, and mixed):**
  - Few-shot examples raised GPT-4's position consistency from 65% to 77.5%, at about 4× the cost per call. — [MT-Bench](https://ar5iv.labs.arxiv.org/html/2306.05685)
  - One example per score level helped GPT-3.5 markedly but not GPT-4. — [Databricks](https://www.databricks.com/blog/LLM-auto-eval-best-practices-RAG)
  - Few-shot prompting did not improve a judge's self-consistency. — [Rating Roulette](https://arxiv.org/html/2510.27106)
- **Judges reward surface appeal.** A maker that optimizes for the judge can be rewarded for tone and length rather than substance:
  - LLMBar: judges prefer superficially appealing outputs over instruction-following ones. — [LLMBar](https://arxiv.org/abs/2310.07641)
  - A constant "null model" response reached an 86.5% length-controlled win rate on AlpacaEval 2.0, 83.0 on Arena-Hard-Auto and 9.55 on MT-Bench. — [Cheating Automatic LLM Benchmarks (ICLR 2025)](https://arxiv.org/abs/2410.07137)
- **Rideo's own evidence:**
  - The fp1 writer, told only what the video model cannot film, split the side-by-side ride, left out the slide into the hay and never showed the barn. It scored brief 5, with a critical issue. That led to the "brief first" rule: a hard moment "is made filmable, never dropped, split or softened". — [Rideo docs/design/first-pass.md](../../docs/design/first-pass.md)
  - Adapting the brief in "story words" (brief.adapt) lifted the riding screenplay's brief score to 9 (overall 7.8 and 7.4, against about 7.3 without), but feasibility stayed at 6. — [Rideo docs/design/first-pass.md](../../docs/design/first-pass.md)

### Inferences
- **Write from a locked plan.** Before any prose, the writer emits a beat plan in which every brief-mandated event has an ID, is mapped to a beat, and has its filmable form chosen (DOC, Agents' Room, Dramatron, DeCRIM). The screenplay is then written from that plan. This makes brief coverage checkable and stops "feasibility" pressure from silently dropping events.
- **Put the reviewer's rubric in the writer prompt as a prioritized checklist, not a flat list.** Brief items are non-negotiable. Feasibility guidance governs *how* each moment is shown, never *whether* it is shown. Rideo's fp1 shows what happens without the priority order.
- **Self-check before submitting.** The maker generates a per-brief yes/no checklist from the brief and the reviewer's rubric (TICK/DeCRIM style) and verifies each item. Measure the gain only with the independent reviewer, because self-assessment is biased (KQ3).
- **Use exemplars for transformations, not finished scenes.** Show "the hard moment X rendered as far off and small / before-and-after a cut", and a list of AI-prose idiosyncrasies to avoid (LAMP taxonomy). Rideo's brief.adapt already moves this way. Whole-scene exemplars risk copying and homogenisation, and their benefit is unproven.

### Gaps
- No controlled study was found that ablates "judge rubric included in the generator prompt" vs not, for creative writing scored by an LLM judge.
- No evidence was found that few-shot exemplars in the maker prompt raise LLM-judged screenplay or story scores.
- No screenplay benchmark with an LLM judge validated against professional script readers was found. Dramatron's evaluation was qualitative, with practitioners.

## KQ3. How do self-refinement methods avoid regressions (edit-only diffs, locked required elements, verification after revision)?

### Takeaway
Naive self-refinement regresses for four reasons:
- The model's own critique is biased and rarely pinpoints errors.
- A loop that shares context with its evaluator optimizes the evaluator's blind spots, so scores rise while true quality stalls or falls.
- A revision aimed at one criterion freely trades away unstated ones, which is how Rideo's "second reader" deleted brief events.

Methods that improve rather than regress share three features: an explicit, decomposed list of constraints, a check after every revision by something more reliable than the reviser (tests, a fresh-context judge, independent verification questions), and rollback or stop rules.

### Cited Findings
- **Self-correction without outside feedback is unreliable:**
  - Huang et al. (ICLR 2024): "LLMs struggle to self-correct their responses without external feedback, and at times, their performance even degrades after self-correction." — [LLMs Cannot Self-Correct Reasoning Yet](https://arxiv.org/abs/2310.01798)
  - Kamoi et al.'s survey (TACL 2024) found no prior work that shows successful self-correction from prompted LLM feedback, except in tasks exceptionally suited to it. Self-correction works when reliable external feedback exists, and large-scale fine-tuning enables it. — [When Can LLMs Actually Correct Their Own Mistakes?](https://arxiv.org/abs/2406.01297)
- **Self-refinement amplifies self-bias:** Xu et al. ("Pride and Prejudice", ACL 2024) studied six models on translation, constrained generation and math. Self-refinement improves fluency and understandability but amplifies self-bias. Larger models and accurate external feedback reduce the bias and produce real gains. — [Pride and Prejudice](https://aclanthology.org/2024.acl-long.826)
- **The loop can game its own evaluator:**
  - Pan, He, Bowman & Feng (July 2024) had GPT-3.5 and GPT-4 act as both author and judge, revising 23 college essays over 5 rounds against a 4-item 1-10 rubric. "The evaluator's ratings improve while the generation quality remains stagnant or even decreases."
  - Shared context between author and judge was the main driver, and more shared history (3 prior iterations rather than 1) widened the gap. A judge with no dialogue history tracked humans, and GPT-4 was less susceptible.

  — [Spontaneous Reward Hacking in Iterative Self-Refinement](https://arxiv.org/html/2407.04549v1). The related ICML 2024 work names the general mechanism "in-context reward hacking" through output refinement. — [Feedback Loops Drive In-Context Reward Hacking](https://arxiv.org/abs/2402.06627)
- **Feedback quality is the bottleneck:**
  - Olausson et al. (ICLR 2024) found that once the cost of repair is counted, gains are "often modest… and are sometimes not present at all". Feedback from a stronger model gave "substantially larger performance gains". — [Is Self-Repair a Silver Bullet?](https://arxiv.org/abs/2306.09896)
  - Tyen et al. (Nov 2023): LLMs cannot find reasoning errors, but can correct them when told where the error is. — [arXiv 2311.08516](https://arxiv.org/abs/2311.08516)
- **Patterns that avoid regressions:**
  - **Decompose, critique, refine (DeCRIM):** list the instruction's granular constraints, have a critic flag the unmet ones, refine only those, and repeat until all are met or a cap is reached. — [DeCRIM](https://arxiv.org/pdf/2410.06458)
  - **Checklist-guided refinement (TICK/STICK):** yes/no checks per instruction drive the revisions. — [TICK](https://arxiv.org/abs/2410.03608v1)
  - **Chain-of-Verification (Dhuliawala et al., Sept 2023):** draft, plan verification questions, answer them *independently so the answers are not biased by the draft*, then revise. This reduced hallucinations across tasks. — [CoVe](https://arxiv.org/abs/2309.11495)
  - **Ground-truth feedback (Reflexion, NeurIPS 2023):** using unit-test results reached 91% pass@1 on HumanEval, against 80% for GPT-4. The gain depends on that external signal. — [Reflexion](https://arxiv.org/abs/2303.11366)
  - **Reference-guided checking:** showing the judge a reference cut GPT-4's math-grading failures from 70% to 15%; CoT alone reached 30%. — [MT-Bench](https://ar5iv.labs.arxiv.org/html/2306.05685)
  - **Edit-based revision of flagged spans** (LAMP taxonomy; WQRM-ranked rewrites) improves prose without wholesale rewriting. — [Can AI writing be salvaged?](https://arxiv.org/abs/2409.14509); [AI-Slop to AI-Polish](https://arxiv.org/abs/2504.07532)
  - **Critique → revision loops originated in Constitutional AI** (Bai et al., Dec 2022, pre-2023), which used them to produce fine-tuning data rather than as an unchecked inference-time loop. — [Constitutional AI](https://arxiv.org/abs/2212.08073)
- **Rideo's own regressions:**
  - The second "filmable" reader also cut the brief's events: "the kite falls every time he runs" became one slow step and one slide. The reviewer marked them missing (story 6 and brief 6 on the kite screenplay; a critical brief issue on the riding one), while feasibility rose by at most one point. Each read took 8-12 minutes, and the pass was removed.
  - Self-edits of storyboard frames were also removed after the kite storyboard's character score fell to 6 (8-9 before).

  — [Rideo docs/design/first-pass.md](../../docs/design/first-pass.md)

### Inferences
A regression-safe revision recipe for Rideo, synthesised from DeCRIM, CoVe, Pan et al. and Olausson:
1. **Lock list.** Every brief-mandated event, character, place and landmark gets an ID, plus the beat(s) that carry it. The reviser gets the lock list as invariants: "transform, never remove".
2. **Localised critique.** Each issue names its scene/beat and proposes a minimal change (Tyen: location is what makes correction work). The reviser returns patches per beat (edit-only diffs), not a full rewrite. Unflagged beats stay byte-identical.
3. **Post-revision verification.** A cheap, separate presence check for each locked ID (binary, one item at a time, CoVe-style questions answered without the draft's framing), then a fresh-context review that shares no conversation with the writer or critic (Pan et al.).
4. **Accept-if-not-worse.** Keep the revision only if every locked ID is present and no dimension drops by more than the judge's noise band (measured as in KQ1). Otherwise roll back to the previous draft.
5. **Cap the loop at 1-2 rounds.** Gains are front-loaded and in-loop reward hacking grows with shared history.

Separately, a reviser told to optimize one criterion (feasibility) with no stated invariants is exactly the setup in which Goodhart effects and content deletion are expected. The "second reader" result is consistent with the literature rather than an anomaly.

### Gaps
- No study was found that measures how often LLM self-revision deletes content in narrative or screenplay text. The evidence comes from adjacent tasks (essays, constraint following, reasoning, code).
- No controlled comparison of diff/patch-style editing against full rewrites for creative text was found. Diff-style editing evidence is mainly from coding tools.

## KQ4. How should conflicting rubric criteria be handled (weighting, explicit requirements, brief-mandated vs writer-chosen risk)?

### Takeaway
Almost nothing in the literature addresses the "brief demands it, feasibility penalises it" conflict directly. Adjacent evidence points one way:
- LLM judges blur criteria and anchor dimensions on one another, so a feasibility score is contaminated by content the brief requires.
- Instance-specific, reference-guided rubrics and checklists make judges more accurate.
- Numeric weights are a brittle, weak lever compared with criterion definitions.

The practical fix is therefore to change the definitions and the gate, not the weights:
- Give the judge the brief-mandated items as givens.
- Define feasibility as the quality of *execution* of mandated moments, not their presence.
- Score brief coverage as a binary hard constraint first.
- Tag each risk as brief-mandated or writer-chosen, so that only writer-chosen risk blocks the writer.

### Cited Findings
- **Criteria blur and anchor:**
  - Hu et al. (ACL 2024): LLM evaluators confuse quality criteria, and their ratings for different aspects correlate with each other more than human ratings do. A third-party review notes that sparser criterion wording made the confusion worse. — [Are LLM-based Evaluators Confusing NLG Quality Criteria?](https://arxiv.org/html/2402.12055v2)
  - Stureborg et al. (2024): "anchoring effects for multi-attribute judgments". — [LLMs are Inconsistent and Biased Evaluators](https://arxiv.org/abs/2405.01724)
- **Weighting is a weak, brittle lever (RaR, July 2025):**
  - Each prompt got 7-20 rubric items weighted as Essential (5), Important (3-4), Optional (1-2) or Pitfall (−1 to −2).
  - Implicit aggregation, where one judge sees all items and gives a holistic score, worked better than explicit weighted sums. Explicit weighting "can be brittle" and is hard to tune.
  - Ablations: removing the category labels scored slightly higher (38.8% vs 37.2%), removing pitfalls changed nothing, and keeping only Essential items dropped the score to 34.9%.
  - Reference-guided rubrics beat reference-free ones (35.9% vs 32.0%), human-written rubrics scored 34.8%, and instance-specific rubrics beat generic ones.

  — [Rubrics as Rewards](https://arxiv.org/html/2507.17746v2)
- **Practitioner guidance:** avoid complicated weighted scores; use one focused binary judge per failure mode. — [Husain & Shankar](https://hamel.dev/blog/posts/evals-faq/)
- **Telling the judge what is required improves it:**
  - Reference-guided grading cut GPT-4's failures from 70% to 15%. — [MT-Bench](https://ar5iv.labs.arxiv.org/html/2306.05685)
  - A judge given a rubric plus a reference answer reached human-level correlation (Pearson 0.897). — [Prometheus](https://arxiv.org/abs/2310.08491)
  - Per-instruction checklists raised judge-human agreement. — [TICK](https://arxiv.org/abs/2410.03608v1)
  - LLMBar's prompting strategies narrowed, but did not close, the gap between judges' instruction-following verdicts and humans'. — [LLMBar](https://arxiv.org/abs/2310.07641)
- **Criteria evolve:** Shankar et al.'s "criteria drift" (EvalGen, UIST 2024) describes how users need criteria to grade outputs, yet grading outputs is what helps them define the criteria. Rubric revision is a normal, expected part of building evaluators. — [Who Validates the Validators?](https://arxiv.org/abs/2404.12272)
- **Rideo's own conflict:**
  - The screenplay reviewer marks feasibility at 5-7 for brief-mandated hard moments on every measured screenplay, and marks the brief down when the writer leaves one out. The doc's conclusion: "No draft can satisfy both, because the conflict is in the brief".
  - brief.adapt raised the riding screenplay's brief score to 9 but left feasibility at 6, because "the reviewer marks riding, trotting and handling a brush risky whatever form they take". On the kite brief it scored 7.9 and 7.4, against about 8.0 without.

  — [Rideo docs/design/first-pass.md](../../docs/design/first-pass.md)

### Inferences
- **A min-over-dimensions gate that includes a dimension the brief structurally caps is unpassable by construction.** No amount of maker work fixes it, and the maker's rational response, cutting the brief's events, is what the second reader did. The gate, not the writer, has to change.
- **Make requirements explicit to the judge.** Pass the working brief's mandated items (IDs plus the chosen filmable form) into the reviewer's input with a conditional definition: "Mandated moments are givens. Do not lower feasibility for their presence. Score whether each is rendered in the safest filmable form, and whether the writer added any risk the brief did not require." This applies the evidence that reference-guided, instance-specific criteria improve judges (MT-Bench, Prometheus, RaR, TICK).
- **Separate brief-mandated risk from writer-chosen risk.** Have the reviewer tag every feasibility issue as `mandated` or `chosen`. Gate the screenplay only on `chosen` risk and on mandated items being in their safest form. Route residual `mandated` risk downstream as information for the storyboard, shot planner and take gate, or escalate it once as a producer decision (brief.adapt, or a person accepting it). This is an inference: no paper tests the split.
- **Use a lexicographic gate, not weights.**
  1. Brief coverage: binary, must pass.
  2. Writer-chosen feasibility: must pass.
  3. Quality dimensions: mean threshold.

  Weights are a weak lever (RaR ablations) and invite tuning to noise.
- **Reduce halo between criteria.** Score coverage and feasibility in separate calls, or require the issue list (with attribution) before any numbers (Hu et al., Stureborg, Chiang & Lee). Keep each judge focused on one failure type (Husain & Shankar).
- **Keep the judge fixed during maker A/B tests.** These are judge-side changes. Make them once, measure the new judge's own noise (KQ1), then hold it fixed for maker comparisons, so maker gains are not confounded with judge changes (criteria drift).

### Gaps
- No paper was found that studies attributing risk to "mandated by the brief" vs "chosen by the writer" in rubric judging, or that evaluates lexicographic vs weighted gates for multi-dimensional creative rubrics. The recommendations above are inferences from adjacent evidence.
- No evidence was found on whether LLM judges reliably follow conditional criterion definitions ("do not penalise X when the brief requires it"). LLMBar suggests judges partly ignore such priorities, so this should be measured on Rideo's own briefs.

## KQ5. What is the evidence on best-of-N sampling with a judge, and its cost/benefit?

### Takeaway
Best-of-N with a judge reliably raises the judge's score, and often real quality, at small N. But:
- The gains saturate.
- They can reverse as N grows or as the judge's idea of quality drifts from real quality (reward overoptimization, winner's curse).
- Selection is least reliable exactly where candidates are close.

In subjective writing, a trained quality model's pick was preferred by experts 66% of the time, and 72.2% when the score gap exceeded one point. So switch between candidates only when the gap is larger than the judge's noise, and always re-score the winner. Mixing sequential revision with parallel sampling is more compute-efficient than pure best-of-N (more than 4× in math), and an independent or panel judge reduces self-preference in selection.

### Cited Findings
- **Overoptimization:** optimizing an imperfect proxy reward too hard lowers true ("gold") quality, in line with Goodhart's law, and best-of-N follows its own functional form (Gao, Schulman & Hilton, Oct 2022; ICML 2023). — [Scaling Laws for Reward Model Overoptimization](https://arxiv.org/abs/2210.10760)
- **Inference-time reward hacking:**
  - Khalaf et al. (June 2025; NeurIPS 2025 spotlight) show best-of-N hacking proxy rewards at inference time through a winner's-curse effect: with more samples, the top-scored output is increasingly one whose proxy score overstates its quality. They propose Best-of-Poisson and HedgeTune to hedge (from search summary and listing pages). — [Inference-Time Reward Hacking in LLMs](https://arxiv.org/abs/2506.19248)
  - Regularized Best-of-N (Jinnai et al., Apr 2024) adds a proximity term to selection to mitigate reward hacking. — [Regularized BoN](https://arxiv.org/abs/2404.01054)
  - An ICLR 2026 follow-up reports that unmodified best-of-N peaks and then declines as N grows, while a pessimistic selection penalty keeps improving (from a search summary). — [From Curiosity to Caution (ICLR 2026)](https://mlanthology.org/iclr/2026/yu2026iclr-curiosity/)
- **Scaling limits and compute-optimal mixes:**
  - Large Language Monkeys (Brown et al., July 2024): coverage grows with samples (SWE-bench Lite rose from 15.9% with 1 sample to 56% with 250). But where no automatic verifier exists, majority voting and reward models "plateau beyond several hundred samples". — [Large Language Monkeys](https://arxiv.org/abs/2407.21787)
  - Snell et al. (Aug 2024): allocating test-time compute per prompt, mixing search against verifiers with adaptive revision, is "more than 4x" more efficient than best-of-N, and the best strategy depends on prompt difficulty. — [Scaling LLM Test-Time Compute Optimally](https://arxiv.org/abs/2408.03314)
  - Olausson et al. (ICLR 2024): at matched cost, the gains from self-repair are modest, which makes sampling more fresh candidates a competitive baseline. — [Is Self-Repair a Silver Bullet?](https://arxiv.org/abs/2306.09896)
- **Best-of-N with judges on open-ended or creative text:**
  - Selecting by checklist gained 6.3 points on WildBench. — [TICK](https://arxiv.org/abs/2410.03608v1)
  - WQRM-selected rewrites were preferred by 9 experienced writers 66% of the time overall, and 72.2% when the reward gap exceeded one point. — [AI-Slop to AI-Polish](https://arxiv.org/abs/2504.07532)
  - The selection ceiling is set by judge accuracy: the best off-the-shelf judge reached 73% agreement with humans on creative-writing pairs, and trained reward models 78%. — [LitBench](https://arxiv.org/abs/2507.00769)
- **Selection-specific biases:**
  - Single-answer grading "may be unable to discern subtle differences between specific pairs". — [MT-Bench](https://ar5iv.labs.arxiv.org/html/2306.05685)
  - Position bias varies by judge and task and is strongly affected by the quality gap between candidates, so it is worst when candidates are close (Shi et al., 2024). — [Judging the Judges: Position Bias](https://arxiv.org/abs/2406.07791)
  - A same-family judge favours its own and low-perplexity outputs. — [Panickssery et al.](https://arxiv.org/abs/2404.13076); [Wataoka et al.](https://arxiv.org/abs/2410.21819)
  - A panel of judges from different model families is less biased and more than 7× cheaper than a single large judge. — [PoLL](https://arxiv.org/abs/2404.18796)
- **Judges are gameable by optimized outputs:** a constant null response reached an 86.5% length-controlled win rate on AlpacaEval 2.0, so aggressive selection pressure can find judge exploits. — [Null Models Achieve High Win Rates](https://arxiv.org/abs/2410.07137)
- **Rideo cost context:** each "second reader" pass over a screenplay took 8-12 minutes of the text model. — [Rideo docs/design/first-pass.md](../../docs/design/first-pass.md)

### Inferences
- **The winner's curse is quantifiable.** If N candidates have equal true quality, picking the maximum of their noisy scores inflates the observed score by about E[max of N standard normals] × σ, with zero real gain:

  | N | Inflation |
  |---|---|
  | 2 | about 0.56σ |
  | 3 | about 0.85σ |
  | 4 | about 1.03σ |
  | 5 | about 1.16σ |

  With σ≈0.5, choosing the best of 3 adds about 0.4 points of pure noise. Always re-score the selected candidate with fresh judge samples before trusting it, and report best-of-N gains only from that re-scoring.
- **Suggested policy for Rideo:**
  - At the screenplay stage, generate a small N (2-4) of drafts in parallel. Filter by the binary brief-coverage checklist first, then rank by the mean of k≥3 fresh-context judge samples (or the probability-weighted score).
  - Prefer a different-family judge or a small panel for selection, to avoid self-preference.
  - Switch away from the first draft only when the gap exceeds the measured noise band (about 1 point, in line with the WQRM 72.2% result).
  - Plan-first generation and targeted, verified revision (KQ2/KQ3) are complements to best-of-N, not alternatives (Snell).
- **Cost.** N drafts cost N× generation plus N·k judge calls. At the video stage, each candidate is expensive and VLM judges are least reliable on absolute scores (KQ1). Targeted regeneration of failing shots, gated by binary checks plus pairwise comparison, is likely to give more per unit of cost than whole-clip best-of-N.
- **Watch for judge-only gains.** If best-of-N or revision raises the in-loop judge's scores but not those of a held-out judge (different prompt or model, no shared context) or of human spot checks, the pipeline is gaming the rubric (Pan et al., Khalaf et al.).

### Gaps
- No creative-writing or screenplay best-of-N study was found that reports quality-vs-N or cost curves with an LLM judge. The WQRM abstract does not state N.
- No study was found of best-of-N selection with VLM judges for generated video takes that reports human-validated gains.
- The ICLR 2026 pessimism result and Khalaf et al.'s method details were taken from search summaries and listing pages, not full-text reads.
