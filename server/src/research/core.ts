/* 四阶段核心：真实观察、目标树选点与 Pi 规划、受控作业、候选知识沉淀。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { articleStep, verifiedArticle, reviewLength, writeReview } from "./review-writing.js";
import { MODEL_TIMEOUT_MS } from "../runtime/budget-meter.js";
import { verifyBranchFolder } from "./branches-files.js";
import type { TaskState } from "../task/types.js";
import type { MemoryService } from "../plugins/memory/service.js";
import { projectPath } from "./project.js";
import { missionResult, republish } from "./publication.js";
import { buildContext, decisionState } from "./context.js";
import { planAuthorized } from "./permission.js";
import { parsePlan, parseLearning } from "./validation.js";
import type { Reasoner } from "./reasoner.js";
import type { AgentCore, Plan, Result, State } from "./types.js";
import type { JobExecutor } from "./executor.js";
import { discoveryFor } from "./continuation.js";
import { reviewDraft } from "./goals.js";
import { createDecision, decide } from "./decision/engine.js";
import { parseProposal } from "./decision/proposal.js";
import type { DecisionProposal, DecisionState } from "./decision/types.js";
import type { ResearchPatch } from "./components.js";
import { withToolScope } from "./tool-arbiter.js";
import type { FeedbackSink } from "./tool-feedback.js";
import type { HorizonDomain } from "./horizon.js";
import { agentStation, assignedSequence, hardwareRun } from "../hardware/agent-run.js";
import { literatureEvidence, validateLiteratureLearning } from "./literature/evidence.js";

export { planAuthorized };

async function reviewProposal(cwd: string, tree: DecisionState, proposal: DecisionProposal) {
  if (tree.acceptance || tree.mission.review === "confirmed") delete proposal.mission_condition;
  if (proposal.mission_condition) await projectPath(cwd, proposal.mission_condition.path);
  for (const path of proposal.observe_paths) await projectPath(cwd, path);
  if (tree.mission.review === "pending") return reviewDraft(tree.mission, proposal);
}

function decisionHold(tree: DecisionState, proposal: DecisionProposal): Plan | undefined {
  const condition = tree.mission.condition;
  if (proposal.decision === "wait") {
    const watch = condition ? [condition.path, ...proposal.observe_paths] : proposal.observe_paths;
    return { decision: "wait", reason: proposal.reason, steps: [], observe_paths: [...new Set(watch)].slice(0, 8) };
  }
  if (proposal.decision === "select" && tree.selectedId && condition) return;
  let reason = tree.reason;
  if (!condition) reason = `需要科学家明确长期目标的实测验收条件：${proposal.reason}`;
  else if (proposal.decision === "complete") reason = "决策模型声明完成，但长期目标实测验收未通过";
  return { decision: "pause", reason, steps: [] };
}

export class ProjectCore implements AgentCore {
  decision?: DecisionState;
  constructor(private readonly task: () => TaskState, private readonly reason: Reasoner, private readonly memory: MemoryService,
    private readonly jobs: JobExecutor, private readonly signal: AbortSignal, private readonly completed: (result: Result) => Promise<void>,
    private readonly strategy: Reasoner = reason,
    private readonly updateComponent?: (patch: ResearchPatch, signal: AbortSignal) => Promise<void>,
    private readonly focusComponent?: (target: string) => Promise<string>, private readonly graphStatus?: () => unknown,
    private readonly relate?: (tree: DecisionState, node: string, signal: AbortSignal) => Promise<DecisionState>,
    private readonly horizon?: (domain: HorizonDomain) => Promise<unknown>, private readonly feedback?: FeedbackSink) {}
  async observe(): Promise<State> {
    const task = this.task();
    await verifyBranchFolder(task);
    const records = this.memory.forTask(task, task.autonomy!.goal);
    const state = await withToolScope({ signal: this.signal }, () => buildContext(task, records));
    const sequence=assignedSequence(task.id);
    if (sequence) state.facts.push({key:"hardware.sequence",value:sequence,timestamp:new Date().toISOString(),source:"station"});
    if (this.graphStatus) state.facts.push({ key: "component.research-graph", value: this.graphStatus(), timestamp: new Date().toISOString(), source: "UI interaction" });
    return state;
  }
  private forModel(state: State) {
    const task = this.task();
    return { ...state, memory: this.memory.forModel(task, state.memory), selectedPaths: task.autonomy?.plan?.observe_paths };
  }
  async plan(state: State): Promise<Plan> {
    const task = this.task();
    const checkpoint = task.autonomy!;
    let tree = structuredClone(checkpoint.decision ?? createDecision(checkpoint.goal));
    if (tree.mission.objective !== checkpoint.goal) {
      const budget = tree.budget;
      tree = createDecision(checkpoint.goal, budget.limit); tree.budget.spent = budget.spent;
    }
    this.decision = tree;
    if (checkpoint.plan?.decision === "pause" && checkpoint.plan.pendingPublication) {
      return republish(task, state, this.reason, this.signal);
    }
    const prior = await missionResult(task, tree);
    if (prior) return prior;
    const length = reviewLength(checkpoint);
    if (length) return writeReview(task.id, checkpoint.goal, length, this.reason, AbortSignal.any([this.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]));
    return this.propose(state, tree);
  }
  private async propose(state: State, tree: DecisionState) {
    const task = this.task();
    const checkpoint = task.autonomy!;
    const proposal = parseProposal(await this.strategy("decide", { goal: checkpoint.goal, guidance: checkpoint.guidance, state: decisionState(this.forModel(state)), tree, previous: checkpoint.learning }, AbortSignal.any([this.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)])));
    const draft = await reviewProposal(task.cwd, tree, proposal);
    if (draft) return draft;
    tree = decide(tree, proposal); this.decision = tree;
    const review = tree.acceptance ? undefined : await missionResult(task, tree);
    if (review) return review;
    return decisionHold(tree, proposal) ?? this.planSelected(tree, state);
  }
  private async planSelected(tree: DecisionState, state: State): Promise<Plan> {
    const checkpoint = this.task().autonomy!;
    const node = tree.nodes.find((n) => n.id === tree.selectedId)!;
    const related = this.relate?.(tree, node.id, this.signal).catch(error => {
      if (this.signal.aborted) throw error;
      return tree;
    });
    const planning = this.reason("plan", {
      goal: node.objective, guidance: checkpoint.guidance, mission: tree.mission, acceptance: tree.acceptance, assessment: tree.assessment,
      node, state: this.forModel(state), previous: checkpoint.learning, permissions: checkpoint.permissions,
    }, AbortSignal.any([this.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]));
    const [relations, rawPlan] = await Promise.all([related, planning]);
    this.decision = relations ?? tree;
    return { ...parsePlan(rawPlan), node_id: node.id };
  }
  async execute(plan: Plan): Promise<Result> {
    const task = this.task();
    if (task.autonomy?.phase === "PAUSED") throw Error("实验已暂停");
    if (!await planAuthorized(task, plan)) throw new Error("实验计划尚未授权");
    this.signal.throwIfAborted();
    const jobId = task.autonomy!.jobId!;
    const authorize = async (tool: import("./tool-arbiter.js").CoreTool) => {
      this.signal.throwIfAborted();
      const current = this.task();
      if (current.autonomy?.jobId !== jobId || current.autonomy.phase === "PAUSED" || !await planAuthorized(current, plan, tool)) throw new Error("TOOL_FORBIDDEN：实验计划授权已失效");
    };
    return this.jobs.start(jobId, task.cwd, plan, this.completed, this.updateComponent, this.focusComponent, authorize, this.horizon, this.feedback,
      async(id,digest,signal)=>{
        const home=agentStation();
        if (!home) throw Error("HARDWARE_FORBIDDEN");
        const guard=()=>{
          const current=this.task();
          if (current.id!==task.id || current.mode!=="research" || current.autonomy?.jobId!==jobId
            || !["EXECUTING","WAITING"].includes(current.autonomy.phase) || current.status==="archived"
            || current.autonomy.authorizedPlan!==JSON.stringify(plan)
            || (current.allowedTools && !current.allowedTools.includes("app_hardware"))) throw Error("HARDWARE_FORBIDDEN");
        };
        const result=await hardwareRun(home,task.id,"submit",AbortSignal.any([signal,this.signal]),guard,{id,digest});
        if (result.state!=="succeeded") throw Error("HARDWARE_INCOMPLETE "+result.state);
        return JSON.stringify(result);
      }, task.autonomy!.origin?.kind === "branch", task.autonomy!.decision?.mission.condition);
  }
  async reflect(result: Result) {
    const task = this.task();
    const article = articleStep(task.id, task.autonomy!.plan);
    if (article) {
      if (!result.evaluation?.passed) throw Error("文稿保存失败，请检查项目目录与写入权限");
      return verifiedArticle(task.cwd, article);
    }
    const literature = literatureEvidence(result, task.autonomy!.lastResult, task.autonomy!.component?.result);
    const discovery = discoveryFor(task.autonomy!, result);
    const context = { goal: task.autonomy!.goal, plan: task.autonomy!.plan, ...(discovery ? { discovery } : {}),
      result: literature ? { ...result, output: "文献摘要证据见 literature，工具原回执已保存。" } : result,
      ...(literature ? { literature } : {}) };
    const response = await this.reason("reflect", context, AbortSignal.any([this.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]));
    const learning = validateLiteratureLearning(context, parseLearning(response, !!discovery));
    this.signal.throwIfAborted();
    // 重启重试反思时，用作业引用去重；候选知识不会被自动当作实测事实。
    if (this.memory.enabled && !this.memory.list({ projectKey: task.cwd }).some((m) => m.refId === result.job_id)) {
      this.memory.add({ kind: "episode", content: learning.summary, lesson: JSON.stringify({ evaluation: result.evaluation, knowledge_update: learning.knowledge_update, next_question: learning.next_question }) },
        { source: "agent_inferred", scope: "project", projectKey: task.cwd, refId: result.job_id });
    }
    return learning;
  }
}
