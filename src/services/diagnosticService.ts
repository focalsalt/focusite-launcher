import { transport } from "./transport";

/** A fix the app can offer as a button; the Rust side decides the list, the UI only draws and sends it back. */
export type FixAction =
  | { type: "retry" }
  | { type: "copyLog" }
  | { type: "openModsFolder" }
  | { type: "switchJava"; major: number }
  | { type: "raiseMemory"; maxMb: number }
  | { type: "disableMod"; modId: string }
  | { type: "openDriverHelp" }
  | { type: "installDependency"; name: string };

export interface DiagnosticResult {
  hasCrash: boolean;
  rootCauseType: string;
  summary: string;
  details: string[];
  suggestion: string;
  executionTimeMicros: number;
  actions: FixAction[];

  // 相容歷史 snake_case 存取
  has_crash?: boolean;
  root_cause_type?: string;
  execution_time_micros?: number;
}

const withLegacyNames = (res: DiagnosticResult): DiagnosticResult => ({
  ...res,
  has_crash: res.hasCrash,
  root_cause_type: res.rootCauseType,
  execution_time_micros: res.executionTimeMicros,
});

export const diagnosticService = {
  diagnoseLogContent: async (logContent: string): Promise<DiagnosticResult> =>
    withLegacyNames(await transport.call<DiagnosticResult>("diagnose_log_content", { logContent })),

  /** Reads the instance's latest.log and the crash report of the same run from disk. */
  diagnoseInstanceLog: async (instanceId: string): Promise<DiagnosticResult> =>
    withLegacyNames(await transport.call<DiagnosticResult>("diagnose_instance_log", { instanceId })),
};
