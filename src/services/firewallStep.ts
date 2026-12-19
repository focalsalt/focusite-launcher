import { ask } from "@tauri-apps/plugin-dialog";
import { currentLanguage, dictionaries } from "@/i18n/language";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { p2pService } from "./p2pService";
import { isDesktop } from "./transport";

const LINUX_HINT_HIDDEN = "focusite_firewall_hint_hidden";

/**
 * Before entering a party: Linux shows which ports to allow. Windows and macOS have no step of ours: the system
 * shows its own firewall prompt when the app first opens its ports (macOS: revisit once the app is signed).
 * Declining never stops the party from starting.
 */
async function firewallStep(): Promise<void> {
  if (!isDesktop()) return;
  const t = dictionaries[currentLanguage()].party;
  try {
    const advice = await p2pService.firewallAdvice();
    if (advice === "linux" && localStorage.getItem(LINUX_HINT_HIDDEN) !== "1") {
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
