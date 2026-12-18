/* 看板概览与任务状态摘要。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";

import "./DashboardView.css";
import dueDoneIcon from "../assets/figma-taskboard/dashboard-due-done.svg";
import dueEditIcon from "../assets/figma-taskboard/dashboard-due-edit.svg";
import processingAnimation from "../assets/figma-taskboard/loading-16.svg";
import { labelPresentation } from "../labels";
import type {
  TaskCardPresentation,
  TaskConversationItem,
} from "../taskConversations";
import type { Task } from "../types";
import { LinearPriorityIcon } from "./LinearIcon";
import { TaskConversationMenu } from "./TaskConversationMenu";

interface DashboardViewProps {
  projectCreatedAt: string | null;
  tasks: Task[];
  presentations: Record<string, TaskCardPresentation>;
  onOpenTask: (task: Task) => void;
  onOpenConversation: (conversation: TaskConversationItem) => void;
}

const PRIORITY_DETAILS = [
  { priority: "urgent", label: "紧急" },
  { priority: "high", label: "高" },
  { priority: "medium", label: "中" },
  { priority: "low", label: "低" },
  { priority: "none", label: "无优先级" },
] satisfies Array<{
  priority: Task["priority"];
  label: string;
}>;

const LABEL_COLORS = [
  "#5e6ad2",
  "#d25e5e",
  "#5eccd2",
  "#f9ac28",
  "#85d254",
  "#5482d2",
  "var(--yf-brand-primary)",
];

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const STARTED_STATUSES = new Set<Task["status"]>([
  "in_progress",
  "in_review",
  "blocked",
]);

interface ProgressPoint {
  timestamp: number;
  scope: number;
  started: number;
  completed: number;
  completions: number;
}

interface ProgressForecast {
  optimisticAt: number;
  conservativeAt: number;
}

function chartDate(value: number, referenceValue?: number) {
  const includeYear = referenceValue !== undefined
    && new Date(value).getFullYear() !== new Date(referenceValue).getFullYear();
  return new Intl.DateTimeFormat("zh-CN", {
    year: includeYear ? "numeric" : undefined,
    month: "short",
    day: "numeric",
  }).format(value);
}

function taskStartValue(task: Task) {
  const createdAt = new Date(task.createdAt).getTime();
  if (task.startDate) return Math.max(createdAt, dayValue(task.startDate));
  if (task.status === "done") return createdAt;
  return Math.max(createdAt, new Date(task.updatedAt).getTime());
}

function buildProgressData(tasks: Task[], todayValue: number, projectCreatedAt: string | null) {
  const scopeTasks = tasks.filter((task) => task.status !== "canceled");
  const completedTasks = scopeTasks.filter((task) => task.status === "done");
  const activeStartedTasks = scopeTasks.filter((task) => STARTED_STATUSES.has(task.status));
  const startedTasks = scopeTasks.filter((task) => (
    task.status === "done" || STARTED_STATUSES.has(task.status)
  ));
  const projectStart = projectCreatedAt
    ? new Date(projectCreatedAt).getTime()
    : todayValue;
  const historyStart = Math.min(projectStart, todayValue);
  const interval = (todayValue - historyStart) / 12;
  const points = Array.from({ length: 13 }, (_, index): ProgressPoint => {
    const timestamp = index === 12 ? todayValue : historyStart + interval * index;
    const previousTimestamp = index === 0 ? historyStart - 1 : historyStart + interval * (index - 1);
    return {
      timestamp,
      scope: scopeTasks.filter((task) => new Date(task.createdAt).getTime() <= timestamp).length,
      started: startedTasks.filter((task) => taskStartValue(task) <= timestamp).length,
      completed: completedTasks.filter((task) => new Date(task.updatedAt).getTime() <= timestamp).length,
      completions: completedTasks.filter((task) => {
        const completedAt = new Date(task.updatedAt).getTime();
        return completedAt > previousTimestamp && completedAt <= timestamp;
      }).length,
    };
  });

  points[points.length - 1] = {
    ...points[points.length - 1],
    scope: scopeTasks.length,
    started: startedTasks.length,
    completed: completedTasks.length,
  };

  const remaining = scopeTasks.length - completedTasks.length;
  const recentStart = Math.max(historyStart, todayValue - 28 * DAY_MS);
  const recentCompletions = completedTasks.filter((task) => (
    new Date(task.updatedAt).getTime() >= recentStart
  )).length;
  const recentWeeks = Math.max(1, (todayValue - recentStart) / WEEK_MS);
  const elapsedWeeks = Math.max(1, (todayValue - historyStart) / WEEK_MS);
  const weeklyVelocity = recentCompletions > 0
    ? recentCompletions / recentWeeks
    : completedTasks.length / elapsedWeeks;
  const forecast = remaining > 0 && weeklyVelocity > 0
    ? {
        optimisticAt: todayValue + (remaining / (weeklyVelocity * 1.4)) * WEEK_MS,
        conservativeAt: todayValue + (remaining / (weeklyVelocity * .6)) * WEEK_MS,
      }
    : null;

  return {
    scope: scopeTasks.length,
    started: activeStartedTasks.length,
    completed: completedTasks.length,
    unstarted: Math.max(0, scopeTasks.length - startedTasks.length),
    points,
    forecast,
  } satisfies {
    scope: number;
    started: number;
    completed: number;
    unstarted: number;
    points: ProgressPoint[];
    forecast: ProgressForecast | null;
  };
}

function dayValue(value: string) {
  return new Date(`${value}T00:00:00`).getTime();
}

function shortDate(value: string) {
  const [, month, day] = value.split("-").map(Number);
  return `${month}月${day}日`;
}

export function DashboardView({
  projectCreatedAt,
  tasks,
  presentations,
  onOpenTask,
  onOpenConversation,
}: DashboardViewProps) {
  const [progressHoverIndex, setProgressHoverIndex] = useState<number | null>(null);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayValue = today.getTime();
  const rangeEnd = new Date(todayValue);
  rangeEnd.setMonth(rangeEnd.getMonth() + 3);
  const rangeEndValue = rangeEnd.getTime();
  const upcomingEnd = todayValue + 14 * 86_400_000;
  const activeTasks = tasks.filter((task) => task.status !== "done" && task.status !== "canceled");
  const overdueTasks = activeTasks.filter((task) => task.dueDate && dayValue(task.dueDate) < todayValue);
  const runningTasks = tasks.filter((task) => presentations[task.id]?.processing.running);
  const upcomingTasks = activeTasks
    .filter((task) => task.dueDate && dayValue(task.dueDate) <= upcomingEnd)
    .sort((left, right) => (left.dueDate ?? "").localeCompare(right.dueDate ?? ""))
    .slice(0, 5);
  const progressData = buildProgressData(tasks, todayValue, projectCreatedAt);
  const progressChart = (() => {
    const left = 0;
    const right = 426;
    const top = 28;
    const bottom = 227;
    const currentX = 294;
    const valueMaximum = Math.max(1, progressData.scope);
    const y = (value: number) => bottom - (value / valueMaximum) * (bottom - top);
    const points = progressData.points.map((point, index) => ({
      ...point,
      x: left + ((currentX - left) * index) / (progressData.points.length - 1),
    }));
    const path = (key: "scope" | "started" | "completed") => points
      .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${y(point[key]).toFixed(2)}`)
      .join(" ");
    const completedPath = path("completed");
    const forecast = progressData.forecast
      ? {
          optimisticX: currentX + ((right - currentX)
            * (progressData.forecast.optimisticAt - todayValue))
            / (rangeEndValue - todayValue),
          conservativeX: currentX + ((right - currentX)
            * (progressData.forecast.conservativeAt - todayValue))
            / (rangeEndValue - todayValue),
        }
      : null;
    return {
      left,
      right,
      top,
      bottom,
      currentX,
      y,
      points,
      scopePath: `${path("scope")} L${right} ${y(progressData.scope).toFixed(2)}`,
      startedPath: path("started"),
      completedPath,
      completedArea: `${completedPath} L${currentX} ${bottom} L${left} ${bottom} Z`,
      forecast,
      maximumCompletions: Math.max(1, ...progressData.points.map((point) => point.completions)),
    };
  })();
  const hoveredProgressPoint = progressHoverIndex === null
    ? null
    : progressChart.points[progressHoverIndex];

  const priorityCounts = PRIORITY_DETAILS.map((detail) => ({
    ...detail,
    count: tasks.filter((task) => task.priority === detail.priority).length,
  }));

  const labelCountMap = new Map<string, number>();
  for (const task of tasks) {
    for (const label of task.labels) {
      labelCountMap.set(label, (labelCountMap.get(label) ?? 0) + 1);
    }
  }
  const labelCounts = [...labelCountMap.entries()]
    .map(([label, count]) => ({ label, count, presentation: labelPresentation(label) }))
    .sort((left, right) => (
      right.count - left.count
      || left.presentation.name.localeCompare(right.presentation.name)
    ));
  const totalLabelAssignments = Math.max(
    1,
    labelCounts.reduce((total, item) => total + item.count, 0),
  );
  const visibleLabelCounts = (labelCounts.length > 12
    ? [
        ...labelCounts.slice(0, 11),
        {
          label: "__other__",
          count: labelCounts.slice(11).reduce((total, item) => total + item.count, 0),
          presentation: {
            ...labelPresentation("其他"),
            name: `其他（${labelCounts.length - 11}个）`,
          },
        },
      ]
    : labelCounts
  ).map((item, index) => ({
    ...item,
    color: item.label === "__other__" ? "#e2e2e2" : LABEL_COLORS[index % LABEL_COLORS.length],
  }));
  const maximumVisibleLabelCount = Math.max(1, ...visibleLabelCounts.map((item) => item.count));

  const attentionItems = activeTasks
    .filter((task) => task.status === "blocked" || presentations[task.id]?.unread)
    .sort((left, right) => {
      const leftUnread = presentations[left.id]?.unread ? 1 : 0;
      const rightUnread = presentations[right.id]?.unread ? 1 : 0;
      return rightUnread - leftUnread
        || right.activityUpdatedAt.localeCompare(left.activityUpdatedAt);
    })
    .slice(0, 5);

  const metrics = [
    {
      label: "处理中",
      value: tasks.filter((task) => task.status === "in_progress").length,
      tone: "progress",
    },
    {
      label: "等你确认",
      value: tasks.filter((task) => task.status === "in_review").length,
      tone: "review",
    },
    {
      label: "遇到阻碍",
      value: tasks.filter((task) => task.status === "blocked").length,
      tone: "blocked",
    },
    { label: "已逾期", value: overdueTasks.length, tone: "overdue" },
    {
      label: "待立项",
      value: tasks.filter((task) => task.status === "backlog").length,
      tone: "backlog",
    },
  ];

  return (
    <div className="dashboard-view">
      <div className="dashboard-content">
        <div className="dashboard-metrics">
          {metrics.map((metric) => {
            const percent = tasks.length ? Math.round((metric.value / tasks.length) * 100) : 0;
            return (
              <article className={`dashboard-metric tone-${metric.tone}`} key={metric.label}>
                <span className="dashboard-metric-label">{metric.label}</span>
                <div className="dashboard-metric-value">
                  <strong>{metric.value}</strong>
                  <b>{percent}%</b>
                </div>
                <span className="dashboard-metric-meter" aria-hidden="true">
                  <i style={{ width: `${percent}%` }} />
                </span>
              </article>
            );
          })}
        </div>

        <div className="dashboard-analysis-heading">
          <h2>项目分析</h2>
        </div>

        <div className="dashboard-grid">
          <section className="dashboard-panel dashboard-primary-panel dashboard-priority-panel">
            <header><span>优先级</span></header>
            <div className="dashboard-priority-list">
              {priorityCounts.map((item) => (
                <div className={`dashboard-priority-row priority-${item.priority}`} key={item.priority}>
                  <span className="dashboard-priority-name">
                    <LinearPriorityIcon priority={item.priority} />
                    {item.label}
                  </span>
                  <span className="dashboard-priority-track">
                    <i style={{ width: `${tasks.length ? (item.count / tasks.length) * 100 : 0}%` }} />
                  </span>
                  <strong>{item.count}</strong>
                </div>
              ))}
            </div>
          </section>

          <section className="dashboard-panel dashboard-primary-panel dashboard-attention-panel">
            <header><span>需要关注（未读、阻塞）</span></header>
            <div className="dashboard-task-list">
              {attentionItems.length ? attentionItems.map((task) => (
                <button
                  type="button"
                  className="dashboard-attention-row"
                  onClick={() => onOpenTask(task)}
                  key={task.id}
                >
                  <span className="dashboard-attention-mark" aria-hidden="true"><i /></span>
                  <strong>{task.title}</strong>
                  <small>ID: {task.identifier}</small>
                </button>
              )) : (
                <div className="dashboard-empty">当前没有需要关注的议题</div>
              )}
            </div>
          </section>

          <section className="dashboard-panel dashboard-primary-panel dashboard-running-panel">
            <header><span>运行中对话</span></header>
            <div className="dashboard-task-list">
              {runningTasks.length ? runningTasks.map((task) => (
                <article className="dashboard-running-card" key={task.id}>
                  <button
                    type="button"
                    className="dashboard-running-open"
                    onClick={() => onOpenTask(task)}
                  >
                    <small>ID: {task.identifier}</small>
                    <strong>{task.title}</strong>
                  </button>
                  <div className="dashboard-running-footer">
                    <span className="task-processing is-running">
                      <img className="task-processing-glyph" src={processingAnimation} alt="" aria-hidden="true" />
                      <span className="task-processing-label">正在处理…</span>
                    </span>
                    <TaskConversationMenu
                      conversations={presentations[task.id].conversations}
                      onOpenConversation={onOpenConversation}
                    />
                  </div>
                </article>
              )) : (
                <div className="dashboard-empty">当前没有运行中的对话</div>
              )}
            </div>
          </section>

          <section className="dashboard-panel dashboard-tertiary-panel dashboard-upcoming-panel">
            <header><span>即将到期</span></header>
            <div className="dashboard-task-list">
              {upcomingTasks.length ? upcomingTasks.map((task) => (
                <button
                  type="button"
                  className="dashboard-upcoming-row"
                  onClick={() => onOpenTask(task)}
                  key={task.id}
                >
                  <img
                    src={task.status === "in_review" ? dueDoneIcon : dueEditIcon}
                    alt=""
                    aria-hidden="true"
                  />
                  <strong>{task.title}</strong>
                  <time>ID: {task.identifier} | {shortDate(task.dueDate!)}</time>
                </button>
              )) : (
                <div className="dashboard-empty">近期没有到期议题</div>
              )}
            </div>
          </section>

          <section className="dashboard-panel dashboard-tertiary-panel dashboard-label-panel">
            <header><span>标签分布 {Math.min(12, labelCounts.length)}</span></header>
            {visibleLabelCounts.length ? (
              <div className="dashboard-label-chart">
                {visibleLabelCounts.map((item) => (
                  <div className="dashboard-label-chart-row" key={item.label}>
                    <strong>{item.presentation.name}</strong>
                    <span>{Math.round((item.count / totalLabelAssignments) * 100)}% | <b>{item.count}</b></span>
                    <i
                      aria-hidden="true"
                      style={{
                        width: `${(item.count / maximumVisibleLabelCount) * 100}%`,
                        background: item.color,
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="dashboard-empty">当前没有标签数据</div>
            )}
          </section>

          <section className="dashboard-panel dashboard-tertiary-panel dashboard-progress-panel">
          <header className="dashboard-progress-header">
            <div className="dashboard-progress-title">
              <span>优先级</span>
            </div>
            <div className="dashboard-progress-legend">
              <span className="tone-scope"><i />范围 <strong>{progressData.scope}</strong></span>
              <span className="tone-started"><i />已开始 <strong>{progressData.started}</strong></span>
              <span className="tone-completed"><i />已完成 <strong>{progressData.completed}</strong></span>
            </div>
          </header>
          <div className="dashboard-progress-body">
            <svg
              className="dashboard-progress-chart"
              viewBox="0 0 426 272"
              role="img"
              aria-label={`项目累计进度：范围 ${progressData.scope}，已开始 ${progressData.started}，已完成 ${progressData.completed}`}
            >
              <defs>
                <linearGradient id="dashboard-progress-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#22b889" stopOpacity=".18" />
                  <stop offset="1" stopColor="#22b889" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="dashboard-progress-forecast-area" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#22b889" stopOpacity=".11" />
                  <stop offset="1" stopColor="#22b889" stopOpacity=".025" />
                </linearGradient>
              </defs>

              <line
                className="dashboard-progress-baseline"
                x1={progressChart.left}
                y1={progressChart.bottom}
                x2={progressChart.right}
                y2={progressChart.bottom}
              />
              <path className="dashboard-progress-completed-area" d={progressChart.completedArea} />
              {progressChart.forecast ? (
                <path
                  className="dashboard-progress-forecast-area"
                  d={`M${progressChart.currentX} ${progressChart.y(progressData.completed)} L${progressChart.forecast.optimisticX} ${progressChart.y(progressData.scope)} L${progressChart.forecast.conservativeX} ${progressChart.y(progressData.scope)} Z`}
                />
              ) : null}
              <path className="dashboard-progress-line tone-scope" d={progressChart.scopePath} />
              <path className="dashboard-progress-line tone-started" d={progressChart.startedPath} />
              <path className="dashboard-progress-line tone-completed" d={progressChart.completedPath} />
              {progressChart.forecast ? (
                <>
                  <path
                    className="dashboard-progress-projection"
                    d={`M${progressChart.currentX} ${progressChart.y(progressData.completed)} L${progressChart.forecast.optimisticX} ${progressChart.y(progressData.scope)}`}
                  />
                  <path
                    className="dashboard-progress-projection"
                    d={`M${progressChart.currentX} ${progressChart.y(progressData.completed)} L${progressChart.forecast.conservativeX} ${progressChart.y(progressData.scope)}`}
                  />
                </>
              ) : null}

              {progressChart.points.slice(1).map((point, index) => {
                if (!point.completions) return null;
                const width = 4;
                const height = 8 + (point.completions / progressChart.maximumCompletions) * 20;
                return (
                  <rect
                    className="dashboard-progress-delivery-bar"
                    x={point.x - width / 2}
                    y={progressChart.bottom - height}
                    width={width}
                    height={height}
                    rx="2"
                    key={`${point.timestamp}-${index}`}
                  />
                );
              })}

              <line
                className="dashboard-progress-now-line"
                x1={progressChart.currentX}
                y1={progressChart.top - 4}
                x2={progressChart.currentX}
                y2={progressChart.bottom + 7}
              />
              <circle className="dashboard-progress-point tone-scope" cx={progressChart.currentX} cy={progressChart.y(progressData.scope)} r="4" />
              <circle className="dashboard-progress-point tone-started" cx={progressChart.currentX} cy={progressChart.y(progressData.completed + progressData.started)} r="4" />
              <circle className="dashboard-progress-point tone-completed" cx={progressChart.currentX} cy={progressChart.y(progressData.completed)} r="4" />

              {hoveredProgressPoint ? (
                <>
                  <line
                    className="dashboard-progress-hover-line"
                    x1={hoveredProgressPoint.x}
                    y1={progressChart.top - 2}
                    x2={hoveredProgressPoint.x}
                    y2={progressChart.bottom + 5}
                  />
                  <g
                    className="dashboard-progress-tooltip"
                    transform={`translate(${hoveredProgressPoint.x > progressChart.right - 172 ? hoveredProgressPoint.x - 172 : hoveredProgressPoint.x + 10} 8)`}
                  >
                    <rect width="162" height="80" rx="9" />
                    <text className="dashboard-progress-tooltip-date" x="12" y="20">
                      {chartDate(hoveredProgressPoint.timestamp)}
                    </text>
                    <text x="12" y="40">范围 {hoveredProgressPoint.scope}</text>
                    <text x="12" y="58">已开始 {Math.max(0, hoveredProgressPoint.started - hoveredProgressPoint.completed)}</text>
                    <text x="88" y="58">已完成 {hoveredProgressPoint.completed}</text>
                    <text className="dashboard-progress-tooltip-delta" x="88" y="40">
                      Δ {hoveredProgressPoint.scope - (progressChart.points[Math.max(0, progressHoverIndex! - 1)]?.scope ?? hoveredProgressPoint.scope)}
                    </text>
                  </g>
                </>
              ) : null}

              {progressChart.points.map((point, index) => {
                const hitWidth = (progressChart.currentX - progressChart.left) / (progressChart.points.length - 1);
                return (
                  <rect
                    className="dashboard-progress-hitbox"
                    x={Math.max(progressChart.left, point.x - hitWidth / 2)}
                    y={progressChart.top - 6}
                    width={index === 0 || index === progressChart.points.length - 1 ? hitWidth / 2 : hitWidth}
                    height={progressChart.bottom - progressChart.top + 16}
                    fill="transparent"
                    role="button"
                    tabIndex={0}
                    aria-label={`${chartDate(point.timestamp)}：范围 ${point.scope}，已开始 ${Math.max(0, point.started - point.completed)}，已完成 ${point.completed}`}
                    onMouseEnter={() => setProgressHoverIndex(index)}
                    onMouseLeave={() => setProgressHoverIndex(null)}
                    onFocus={() => setProgressHoverIndex(index)}
                    onBlur={() => setProgressHoverIndex(null)}
                    onClick={() => setProgressHoverIndex(index)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") setProgressHoverIndex(index);
                    }}
                    key={`${point.timestamp}-${index}`}
                  />
                );
              })}

              <text className="dashboard-progress-axis-label" x={progressChart.left} y="260">
                {chartDate(progressChart.points[0].timestamp)}
              </text>
              <text className="dashboard-progress-axis-label is-current" x={progressChart.currentX} y="260" textAnchor="middle">
                {chartDate(todayValue)}
              </text>
              <text className="dashboard-progress-axis-label" x={progressChart.right} y="260" textAnchor="end">
                {chartDate(rangeEndValue, todayValue)}
              </text>
            </svg>
          </div>
          </section>
        </div>
      </div>
    </div>
  );
}
