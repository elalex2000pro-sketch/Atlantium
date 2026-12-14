"use client";

import dynamic from "next/dynamic";

import type { TaskDialogProps } from "@/components/task-form";

const TaskForm = dynamic(() => import("@/components/task-form").then((module) => module.TaskForm), {
  ssr: false,
});

export function TaskDialog(props: TaskDialogProps) {
  return props.open ? <TaskForm key={props.task?.id} {...props} /> : null;
}
