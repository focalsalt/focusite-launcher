import React, { useState } from "react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Activity, FolderOpen, Pencil, Play, Plus, Server, Trash2 } from "lucide-react";
import { instanceService } from "@/services/instanceService";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MinecraftInstance } from "@/types/navigation";
import type { ServerEntry, ServerPingResult } from "@/services/instanceService";
import { FramelessEmptyState, tabContentVariants } from "./shared";
import { useI18n } from "@/i18n";
import { Tip } from "@/components/ui/tooltip";
import { localizeBackendText } from "@/lib/errorMessage";
import { cn } from "@/lib/utils";

type PackMode = "prompt" | "enabled" | "disabled";
const PACK_MODES: PackMode[] = ["prompt", "enabled", "disabled"];
const modeOf = (v?: number | null): PackMode => (v === 1 ? "enabled" : v === 0 ? "disabled" : "prompt");
const valueOf = (m: PackMode): number | null => (m === "enabled" ? 1 : m === "disabled" ? 0 : null);

/** servers.dat stores the icon as bare base64, while a ping returns a full data URI. Falls back to a placeholder if it can't be decoded. */
const ServerIcon: React.FC<{ icon?: string; alt: string }> = ({ icon, alt }) => {
  const [failed, setFailed] = useState(false);
  if (!icon || failed) {
    return (
      <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-brand/10 border border-brand/20 text-brand-light shrink-0">
        <Server className="h-6 w-6" />
      </div>
    );
  }
  return (
    <img
      src={icon.startsWith("data:") ? icon : `data:image/png;base64,${icon}`}
      alt={alt}
      onError={() => setFailed(true)}
      className="h-12 w-12 rounded-lg object-cover bg-black/40 border border-white/10 shrink-0"
    />
  );
};

interface ServersTabProps {
  instance: MinecraftInstance;
  servers: ServerEntry[];
  setServers: (servers: ServerEntry[]) => void;
  onLaunch: (id: string, quickPlayType?: "singleplayer" | "multiplayer", quickPlayTarget?: string) => void;
  isLaunching: boolean;
  isRunning: boolean;
  tabDirection: number;
  ref?: React.Ref<HTMLDivElement>;
}

export const ServersTab: React.FC<ServersTabProps> = ({ instance, servers, setServers, onLaunch, isLaunching, isRunning, tabDirection, ref }: ServersTabProps) => {
  const { t } = useI18n();
  const [pingResults, setPingResults] = useState<Record<string, ServerPingResult | null>>({});
  const [isPinging, setIsPinging] = useState<Record<string, boolean>>({});
  /** The dialog's target: "new", the index of the server being edited, or closed. */
  const [dialogTarget, setDialogTarget] = useState<"new" | number | null>(null);
  const [newServerName, setNewServerName] = useState<string>("");
  const [newServerIp, setNewServerIp] = useState<string>("");
  const [packMode, setPackMode] = useState<PackMode>("prompt");
  const isEditing = typeof dialogTarget === "number";

  const openDialog = (target: "new" | number) => {
    const server = typeof target === "number" ? servers[target] : undefined;
    setNewServerName(server?.name ?? "");
    setNewServerIp(server?.ip ?? "");
    setPackMode(modeOf(server?.accept_textures));
    setDialogTarget(target);
  };

  return (
    <>
              <motion.div
                key="servers"
                custom={tabDirection}
                ref={ref}
                variants={tabContentVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="space-y-4"
              >
                <div className="flex items-center justify-between pb-2 border-b border-white/5">
                  <div>
                    <h2 className="text-sm font-bold text-white">{t.servers.title(servers.length)}</h2>
                    <p className="text-xs text-slate-400">
                      {t.servers.desc}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => openDialog("new")}
                      className="bg-brand hover:bg-brand-hover text-on-solid text-xs h-8 font-medium"
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      {t.servers.add}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => instanceService.openInstanceDirectory(instance.id, "minecraft")}
                      className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                    >
                      <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                      {t.servers.openGameDir}
                    </Button>
                  </div>
                </div>

                {servers.length === 0 ? (
                  <FramelessEmptyState
                    icon={Server}
                    title={t.servers.emptyTitle}
                    description={t.servers.emptyDesc}
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {servers.map((server, idx) => {
                      const ping = pingResults[server.ip];
                      const pinging = isPinging[server.ip];

                      const handlePing = async () => {
                        setIsPinging((prev) => ({ ...prev, [server.ip]: true }));
                        try {
                          const parts = server.ip.split(":");
                          const host = parts[0];
                          const port = parts.length > 1 ? parseInt(parts[1], 10) : 25565;
                          const res = await instanceService.pingServer(host, isNaN(port) ? undefined : port);
                          setPingResults((prev) => ({ ...prev, [server.ip]: res }));
                        } catch (_) {
                          setPingResults((prev) => ({ ...prev, [server.ip]: null }));
                        } finally {
                          setIsPinging((prev) => ({ ...prev, [server.ip]: false }));
                        }
                      };

                      return (
                        <div
                          key={`${server.ip}-${idx}`}
                          className="flex flex-col justify-between rounded-xl border border-white/5 bg-white/[0.02] hover:bg-white/[0.04] p-3.5 transition-all"
                        >
                          <div className="flex items-start gap-3">
                            <ServerIcon
                              key={server.icon_base64 || ping?.favicon_base64}
                              icon={server.icon_base64 || ping?.favicon_base64}
                              alt={server.name}
                            />

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <h4 className="font-semibold text-white text-sm truncate">
                                  {server.name}
                                </h4>
                                {ping && (
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-3xs py-0 px-1.5 font-mono",
                                      ping.latency_ms < 80 ? "border-success-500/40 text-success-400" : ping.latency_ms < 180 ? "border-warning-500/40 text-warning-400" : "border-danger-500/40 text-danger-400",
                                    )}
                                  >
                                    {ping.latency_ms} ms
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">
                                {server.ip}
                                {ping ? ` • ${ping.online_players}/${ping.max_players}` : ""}
                              </p>
                              <p className="text-2xs text-slate-400 mt-1 truncate">
                                {ping ? (
                                  <span className="text-slate-300">{localizeBackendText(ping.motd)}</span>
                                ) : (
                                  t.servers.notPinged
                                )}
                              </p>
                            </div>
                          </div>

                          <div className="mt-3.5 pt-2.5 border-t border-white/5 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-1.5">
                              <Tip label={t.servers.pingAttr}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={handlePing}
                                  disabled={pinging}
                                  className="h-7 px-2 text-slate-400 hover:text-white"
                                >
                                  <Activity className={cn("w-3.5 h-3.5 mr-1", pinging && "animate-spin")} />
                                  Ping
                                </Button>
                              </Tip>

                              <Tip label={t.servers.editAttr}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openDialog(idx)}
                                  aria-label={t.servers.editAttr}
                                  className="h-7 px-2 text-slate-400 hover:text-white"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                              </Tip>

                              <Tip label={t.servers.removeAttr}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={async () => {
                                    const next = servers.filter((_, i) => i !== idx);
                                    setServers(next);
                                    await instanceService.saveInstanceServers(instance.id, next);
                                  }}
                                  aria-label={t.servers.removeAttr}
                                  className="h-7 px-2 text-slate-400 hover:text-danger-400"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </Tip>
                            </div>

                            <Button
                              size="sm"
                              onClick={() => onLaunch(instance.id, "multiplayer", server.ip)}
                              disabled={isLaunching || isRunning}
                              className="bg-brand hover:bg-brand-hover text-on-solid font-medium h-7 px-3 text-xs shadow-sm shadow-brand/30"
                            >
                              <Play className="w-3.5 h-3.5 mr-1 fill-current" />
                              {t.servers.quickPlay}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </motion.div>
        {/* 新增伺服器對話框 */}
        <Dialog open={dialogTarget !== null} onOpenChange={(open) => !open && setDialogTarget(null)}>
          <DialogContent className="max-w-md bg-slate-900 border-white/10 text-white">
            <DialogHeader>
              <DialogTitle className="text-sm font-bold flex items-center gap-2">
                <Server className="w-4 h-4 text-brand-light" />
                {isEditing ? t.servers.editDialogTitle : t.servers.addDialogTitle}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div>
                <label htmlFor="server-name" className="text-slate-400 mb-1 block">{t.servers.nameLabel}</label>
                <Input id="server-name"
                  value={newServerName}
                  onChange={(e) => setNewServerName(e.target.value)}
                  placeholder={t.servers.namePlaceholder}
                  className="bg-white/5 border-white/10 text-xs"
                />
              </div>
              <div>
                <label htmlFor="server-address" className="text-slate-400 mb-1 block">{t.servers.addressLabel}</label>
                <Input id="server-address"
                  value={newServerIp}
                  onChange={(e) => setNewServerIp(e.target.value)}
                  placeholder={t.servers.addressPlaceholder}
                  className="bg-white/5 border-white/10 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="server-pack" className="text-slate-400 mb-1 block">{t.servers.resourcePackLabel}</label>
                <Select value={packMode} onValueChange={(v) => setPackMode(v as PackMode)}>
                  <SelectTrigger id="server-pack" className="h-8">
                    <SelectValue>{t.servers.resourcePackModes[packMode]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {PACK_MODES.map((m) => (
                      <SelectItem key={m} value={m}>{t.servers.resourcePackModes[m]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-2xs text-slate-400">{t.servers.resourcePackHint}</p>
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" size="sm" onClick={() => setDialogTarget(null)} className="border-white/10 text-xs">
                {t.common.cancel}
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  if (!newServerName.trim() || !newServerIp.trim()) return;
                  const entry: ServerEntry = {
                    ...(typeof dialogTarget === "number" ? servers[dialogTarget] : { icon_base64: undefined }),
                    name: newServerName.trim(),
                    ip: newServerIp.trim(),
                    accept_textures: valueOf(packMode),
                  };
                  const next = typeof dialogTarget === "number" ? servers.map((s, i) => (i === dialogTarget ? entry : s)) : [...servers, entry];
                  setServers(next);
                  await instanceService.saveInstanceServers(instance.id, next);
                  setDialogTarget(null);
                }}
                className="bg-brand hover:bg-brand-hover text-on-solid text-xs"
              >
                {isEditing ? t.servers.saveEdit : t.servers.addToList}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </>
  );
};
