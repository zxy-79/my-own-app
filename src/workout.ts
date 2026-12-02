import { api } from "./api";
import { localDate } from "./utils";

type Run = <T>(operation: () => Promise<T>) => Promise<T>;

/** 用训练模板生成一次当天的训练记录（含动作与组），返回新建的训练。 */
export function beginWorkoutFromTemplate(
  template: Record<string, any>,
  data: Record<string, any>,
  run: Run,
): Promise<Record<string, any>> {
  const exercises = data.workoutTemplateExercises
    .filter((item: Record<string, any>) => item.template_id === template.id)
    .sort((a: Record<string, any>, b: Record<string, any>) => Number(a.sort_order) - Number(b.sort_order));
  return run(async () => {
    const created = await api.create("workouts", {
      template_id: template.id,
      name: template.name,
      body_part: template.body_part,
      workout_date: localDate(),
      status: "in_progress",
      started_at: new Date().toISOString(),
    });
    for (const [index, exercise] of exercises.entries()) {
      const actual = await api.create("workoutExercises", { workout_id: created.id, name: exercise.name, sort_order: index });
      for (let set = 1; set <= Number(exercise.target_sets || 1); set += 1) {
        await api.create("workoutSets", {
          workout_exercise_id: actual.id,
          set_number: set,
          reps: exercise.target_reps,
          weight: exercise.target_weight,
          completed: 0,
        });
      }
    }
    return created;
  });
}

/** 计划星期用 1–7 表示周一到周日，JS 的 getDay() 里周日是 0。 */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T12:00:00`).getDay();
  return day === 0 ? 7 : day;
}
