import type { LibraryStatus } from "./contracts"

export const libraryStatusOptions: { value: LibraryStatus; label: string }[] = [
  { value: "watching", label: "Watching" },
  { value: "planned", label: "Plan to watch" },
  { value: "completed", label: "Completed" },
  { value: "on-hold", label: "On hold" },
  { value: "dropped", label: "Dropped" },
]

export const defaultHomeWatchlistStatuses = libraryStatusOptions
  .filter(option => option.value !== "completed")
  .map(option => option.value)
