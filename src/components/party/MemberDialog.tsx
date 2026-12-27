import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { Progress } from "@/components/ui/progress";
import { ProgressDialog } from "@/components/ui/progress-dialog";
import { useI18n } from "@/i18n";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { partyService, type ShareInfo, useParty } from "@/services/partyService";
import { type JoinPlan, type JoinStep, joinSharedWorld, linkSharedWorld, planJoin } from "@/services/worldJoin";

/** Instance name, version, loader and mod count of a shared world. */
export const ShareInfoLines: React.FC<{ share: ShareInfo }> = ({ share }) => {
  const { t } = useI18n();
  const { spec } = share;
  const unknown = spec.mods.filter((m) => m.side === "unknown").length;
  return (
    <div className="space-y-0.5 text-xs">
      <p className="font-semibold text-slate-100">{spec.instanceName}</p>
      <p className="text-slate-400">
        {spec.mcVersion} · {spec.loader}
      </p>
      <p className="text-slate-400">{t.party.modCount(spec.mods.length, unknown)}</p>
    </div>
  );
};

/** Java profile ids come without dashes; the usual form has them. */
const formatUuid = (id: string): string =>
  id.length === 32 ? `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}` : id;

interface MemberDialogProps {
  memberId: string | null;
  onClose: () => void;
}

/** What a click on a member offers: joining their shared world, and the host's member controls. */
export const MemberDialog: React.FC<MemberDialogProps> = ({ memberId, onClose }) => {
  const { t } = useI18n();
  const party = useParty();
  const member = party.members.find((m) => m.id === memberId);
  const share = party.shares.find((s) => s.by === memberId);
  const isHost = party.self !== null && party.self === party.host;
  const other = memberId !== party.self;
  const canJoin = !!share && other;
  const canManage = isHost && other;
  const linked = party.world.with === memberId && party.world.state === "linked";
  const open = !!member;
  const playingShare = member?.playing ? party.shares.find((x) => x.by === member.playing) : undefined;

  const [plan, setPlan] = useState<JoinPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [step, setStep] = useState<JoinStep | null>(null);
  const [trusted, setTrusted] = useState(false);
  // Own instance: only the tunnel is built; the guest starts a matching instance of their choice.
  const [own, setOwn] = useState(true);

  // What joining would do is worked out when the dialog opens (and again if the shared world changes).
  const spec = share?.spec;
  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    setTrusted(false);
    if (!open || !canJoin || !spec || linked) return;
    let stale = false;
    planJoin(spec)
      .then((p) => !stale && setPlan(p))
      .catch((e) => !stale && setPlanError(toUserMessage(e)));
    return () => {
      stale = true;
    };
  }, [open, canJoin, spec, linked]);

  const running = step !== null;
  // Code from the sharer only reaches this computer when a loader jar is fetched or mods are installed.
  const needsTrust = !own && !!plan && (plan.install.length > 0 || (!plan.instanceId && !!spec?.customJar));
  const stepText: Record<JoinStep, string> = {
    linking: t.party.stepLinking,
    jar: t.party.stepJar,
    creating: t.party.stepCreating,
    provisioning: t.party.stepProvisioning,
    mods: t.party.stepMods,
  };

  const join = async () => {
    if (!share || (needsTrust && !trusted)) return;
    try {
      if (own) {
        setStep("linking");
        await linkSharedWorld(share);
        toast(t.party.linkedOwn(`${share.spec.mcVersion} · ${share.spec.loader}`), "success");
      } else if (plan) {
        await joinSharedWorld(share, plan, setStep);
        toast(t.party.joinedDone(share.spec.instanceName), "success");
      }
      onClose();
    } catch (e) {
      toast(t.party.joinFailed(toUserMessage(e)), "error");
    } finally {
      setStep(null);
    }
  };

  return (
    <>
    <Dialog open={open} onOpenChange={(o) => !o && !running && onClose()}>
      <DialogContent className="max-w-sm border-white/10 bg-slate-900/98 text-slate-100" onClose={running ? undefined : onClose}>
        <DialogHeader>
          <DialogTitle className="pr-8 text-base font-bold">{canJoin ? t.party.joinWorldTitle : member?.name}</DialogTitle>
          {canJoin && <DialogDescription className="text-xs text-slate-400">{t.party.joinWorldDesc(member?.name ?? "")}</DialogDescription>}
        </DialogHeader>
        {member && (
          <div className="flex items-center gap-3 rounded-xl bg-white/5 p-3">
            <PlayerAvatar username={member.name} size={40} />
            <div className="min-w-0 space-y-0.5 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-slate-100">
                <span className="truncate">{member.name}</span>
                {member.id === party.host && (
                  <span className="shrink-0 rounded bg-brand/20 px-1.5 text-3xs text-brand-light">{t.party.hostBadge}</span>
                )}
              </p>
              <p className="break-all font-mono text-3xs text-slate-400">{formatUuid(member.id)}</p>
              <p className="text-slate-400">{t.party.memberJoined(new Date(member.joinedAt).toLocaleString())}</p>
              {playingShare && <p className="text-slate-300">{t.party.memberPlaying(playingShare.spec.instanceName)}</p>}
            </div>
          </div>
        )}
        {share && canJoin && (
          <div className="space-y-2">
            <ShareInfoLines share={share} />
            {!linked && (
              <div className="grid grid-cols-2 gap-1 text-xs">
                {([true, false] as const).map((value) => (
                  <Button
                    key={String(value)}
                    size="sm"
                    variant={own === value ? "default" : "outline"}
                    disabled={running}
                    className="h-auto whitespace-normal py-1.5 text-xs"
                    onClick={() => setOwn(value)}
                  >
                    {value ? t.party.joinOwn : t.party.joinBuild}
                  </Button>
                ))}
              </div>
            )}
            {own && !linked && <p className="rounded-lg bg-white/5 p-2 text-xs text-slate-300">{t.party.ownHint}</p>}
            {!own && plan && !linked && (
              <div className="space-y-1 rounded-lg bg-white/5 p-2 text-xs text-slate-300">
                <p>{plan.instanceId ? t.party.useExisting : t.party.willCreate(share.spec.instanceName)}</p>
                {plan.install.length > 0 && <p>{t.party.willDownload(plan.install.length)}</p>}
                {plan.manual.length > 0 && (
                  <p className="text-warning-300">{t.party.manualMods(member?.name ?? "", plan.manual.map((m) => m.filename).join(", "))}</p>
                )}
              </div>
            )}
            {needsTrust && !linked && (
              <div className="space-y-2 rounded-lg border border-warning-300/30 bg-warning-300/10 p-2 text-xs">
                <p className="text-warning-300">{t.party.trustWarning(member?.name ?? "", !plan.instanceId && !!spec?.customJar)}</p>
                <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                  <Checkbox checked={trusted} onCheckedChange={setTrusted} disabled={running} />
                  {t.party.trustConfirm(member?.name ?? "")}
                </label>
              </div>
            )}
            {planError && <p className="text-xs text-danger-300">{t.party.planFailed(planError)}</p>}
          </div>
        )}
        <DialogFooter className="gap-2">
          {canManage && !running && (
            <>
              <Button
                variant="outline"
                size="sm"
                className="border-white/10 bg-white/5 text-xs"
                onClick={() => {
                  partyService.transfer(memberId!);
                  onClose();
                }}
              >
                {t.party.transferHost}
              </Button>
              <Button
                size="sm"
                variant="destructive" className="text-xs"
                onClick={() => {
                  partyService.kick(memberId!);
                  onClose();
                }}
              >
                {t.party.kickMember}
              </Button>
            </>
          )}
          {canJoin &&
            (linked ? (
              <Button
                size="sm"
                variant="secondary"
                className="text-xs"
                onClick={() => {
                  partyService.leaveWorld();
                  onClose();
                }}
              >
                {t.party.leaveWorld}
              </Button>
            ) : (
              <Button size="sm" className="text-xs" disabled={(!own && !plan) || running || party.world.state !== "idle" || (needsTrust && !trusted)} onClick={() => void join()}>
                {t.party.joinWorld}
              </Button>
            ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ProgressDialog open={running} title={t.party.joinWorldTitle} description={share?.spec.instanceName}>
      <Progress showBar={false} expandable={false} label={step ? stepText[step] : ""} />
    </ProgressDialog>
    </>
  );
};
