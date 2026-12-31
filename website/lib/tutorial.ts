// The embedded renderer owns the walkthrough. The page shows its instructions
// outside the scaled viewport so they stay readable even on a phone.
export const steps = {
  welcome: [
    0,
    "Try Cosmo with a sample video",
    "Follow eight steps to make a short MP3. Nothing is saved.",
    "Start tutorial",
  ],
  search: [
    1,
    "Find a video",
    "Type “Catharsis” in the search bar or use the sample.",
    "Try Catharsis",
  ],
  choose: [
    2,
    "Choose your video",
    "Select Catharsis to see its export options.",
    "Select video",
  ],
  loading: [2, "Loading the preview…", "Cosmo is checking the available formats.", ""],
  format: [3, "Choose an audio format", "Select MP3 to keep just the audio.", "Select MP3"],
  trim: [4, "Trim the clip", "Drag the handles or enter start and end times.", "Next"],
  overview: [
    5,
    "See the video details",
    "Select the thumbnail to open the overview.",
    "Open details",
  ],
  queue: [
    6,
    "Build a queue",
    "Add this clip to the queue. Each item keeps its own settings.",
    "Add to queue",
  ],
  start: [
    7,
    "Run the queue",
    "Select Start download to simulate the transfer.",
    "Start download",
  ],
  progress: [7, "Watch the progress", "The sample will finish in a few seconds.", ""],
  history: [8, "Find your finished clip", "Open History to see your MP3.", "Open History"],
} as const;

export type Step = keyof typeof steps;
export type TargetBox = { left: number; top: number; width: number; height: number };
export type Guide = { step: Step; fullLength: boolean; target: TargetBox | null };
export type GuideAction = "next" | "back" | "skip";

const storageKey = "cosmo:tutorial:v1";
export type Outcome = "complete" | "skip";

export function rememberTutorial(outcome?: Outcome) {
  try {
    if (outcome) localStorage.setItem(storageKey, outcome);
    else localStorage.removeItem(storageKey);
  } catch {
    // The tour is also usable with browser storage disabled.
  }
}

export function firstVisit() {
  try {
    return !localStorage.getItem(storageKey);
  } catch {
    return true;
  }
}
