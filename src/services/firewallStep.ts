import { ask } from "@tauri-apps/plugin-dialog";
import { currentLanguage, dictionaries } from "@/i18n/language";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { p2pService } from "./p2pService";
import { isDesktop } from "./transport";

const LINUX_HINT_HIDDEN = "focusite_firewall_hint_hidden";

/**
 * Before entering a party: Windows offers to add the firewall rule, Linux shows which ports to allow.
 * macOS has no step yet (the system asks for itself; revisit once the app is signed).
 * Declining never stops the party from starting.
 */
async function firewallStep(): Promise<void> {
  if (!isDesktop()) return;
  const t = dictionaries[currentLanguage()].party;
  try {
    const advice = await p2pService.firewallAdvice();
    if (advice === "windows") {
      const add = await ask(t.firewallWindowsBody, { title: t.firewallTitle, kind: "warning", okLabel: t.firewallAddRule, cancelLabel: t.firewallSkip });
      if (add) await p2pService.firewallSetup();
    } else if (advice === "linux" && localStorage.getItem(LINUX_HINT_HIDDEN) !== "1") {
      const hide = await ask(t.firewallLinuxBody, { title: t.firewallTitle, kind: "info", okLabel: t.firewallLinuxHide, cancelLabel: t.firewallLinuxOk });
      if (hide) localStorage.setItem(LINUX_HINT_HIDDEN, "1");
    }
  } catch (e) {
    toast(toUserMessage(e), "error");
  }
}

/** Runs a party action (create, join, invite) after the firewall step. */
export async function withFirewallStep(run: () => Promise<boolean>): Promise<boolean> {
  await firewallStep();
  return run();
}
