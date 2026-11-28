import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";
import {
  Archive,
  Download,
  Inbox,
  Search,
  Send,
} from "lucide-react";
import { MndptLoader } from "@/components/MndptLoader";
import { useEffect, useMemo, useState } from "react";
import {
  EmptyState,
  STATUS_META,
  StatusBadge,
  formatDateTime,
  structureRecipient,
  structureSender,
  type DocumentStatus,
} from "./shared";

type Mode = "inbox" | "sent";

function filtersFor(mode: Mode): Array<{ key: "all" | DocumentStatus | "urgent" | "a_traiter"; label: string }> {
  if (mode === "inbox") {
    // Les courriers classés (traite) restent accessibles via le bouton Archives.
    return [
      { key: "all", label: "Tous" },
      { key: "a_traiter", label: "À traiter" },
      { key: "envoye", label: "Non ouverts" },
      { key: "urgent", label: "Urgents" },
      { key: "en_retard", label: "En retard" },
    ];
  }
  return [
    { key: "all", label: "Tous" },
    { key: "envoye", label: "Envoyés" },
    { key: "en_cours", label: "En cours" },
    { key: "en_retard", label: "En retard" },
    { key: "urgent", label: "Urgents" },
    { key: "traite", label: "Classés" },
  ];
}

export function DocumentsList({
  mode,
  onOpen,
  onCreate,
}: {
  mode: Mode;
  onOpen: (id: Id<"documents">) => void;
  onCreate?: () => void;
}) {
  const FILTERS = filtersFor(mode);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | DocumentStatus | "urgent" | "a_traiter">("all");
  const [sortMode, setSortMode] = useState<"recent" | "urgent">("recent");
  const [showArchived, setShowArchived] = useState(false);

  // Préférences pilotées par l'assistant personnel
  useEffect(() => {
    const apply = (raw?: string | null) => {
      try {
        const prefs = JSON.parse(
          raw || localStorage.getItem("scandoc-docs-prefs") || "{}",
        ) as {
          filter?: string;
          sort?: string;
          search?: string;
          mode?: string;
        };
        if (prefs.search != null) setQuery(String(prefs.search));
        if (prefs.sort === "urgent" || prefs.sort === "recent") {
          setSortMode(prefs.sort);
        }
        if (prefs.filter === "urgent") setFilter("urgent");
        else if (
          prefs.filter &&
          ["all", "envoye", "consulte", "en_cours", "en_retard", "traite"].includes(
            prefs.filter,
          )
        ) {
          setFilter(prefs.filter as "all" | DocumentStatus);
        }
      } catch {
        /* ignore */
      }
    };
    apply(null);
    const onPrefs = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { filter?: string; sort?: string; search?: string }
        | undefined;
      if (detail) {
        try {
          localStorage.setItem(
            "scandoc-docs-prefs",
            JSON.stringify({
              ...JSON.parse(localStorage.getItem("scandoc-docs-prefs") || "{}"),
              ...detail,
            }),
          );
        } catch {
          /* ignore */
        }
      }
      apply(null);
    };
    window.addEventListener("scandoc:docs-prefs", onPrefs as EventListener);
    return () =>
      window.removeEventListener("scandoc:docs-prefs", onPrefs as EventListener);
  }, []);

  // Liste complète (sans filtre statut) pour compteurs + filtre local fiable
  const result = useQuery(
    mode === "inbox" ? api.documents.inbox : api.documents.sent,
    {
      search: query.trim() || undefined,
      includeArchived: showArchived,
      limit: 80,
    },
  );

  const allDocuments = Array.isArray(result) ? result : undefined;

  const counts = useMemo(() => {
    const base = { all: allDocuments?.length ?? 0 } as Record<string, number>;
    for (const key of Object.keys(STATUS_META) as DocumentStatus[]) {
      base[key] =
        allDocuments?.filter((d) => d.status === key).length ?? 0;
    }
    base.urgent =
      allDocuments?.filter(
        (d) =>
          Boolean((d as { urgent?: boolean }).urgent) && d.status !== "traite",
      ).length ?? 0;
    base.a_traiter =
      allDocuments?.filter((d) =>
        d.status === "consulte" ||
        d.status === "en_cours" ||
        d.status === "en_retard",
      ).length ?? 0;
    return base;
  }, [allDocuments]);

  const documents = useMemo(() => {
    if (!allDocuments) return undefined;
    let list = allDocuments;
    // Reçus : masquer classés (sécurité UI)
    if (mode === "inbox") {
      list = list.filter(
        (d) => d.status !== "traite" && !(d as { closedAt?: number }).closedAt,
      );
    }
    if (filter === "urgent") {
      list = list.filter(
        (d) => Boolean((d as { urgent?: boolean }).urgent) && d.status !== "traite",
      );
    } else if (filter === "a_traiter") {
      // Ouverts / en cours / retard — plus seulement « reçus » (non lus)
      list = list.filter((d) =>
        d.status === "consulte" ||
        d.status === "en_cours" ||
        d.status === "en_retard",
      );
    } else if (filter !== "all") {
      list = list.filter((d) => d.status === filter);
    }
    const sorted = [...list];
    if (sortMode === "urgent") {
      sorted.sort((a, b) => {
        const ua = a.status !== "traite" && Boolean((a as { urgent?: boolean }).urgent) ? 1 : 0;
        const ub = b.status !== "traite" && Boolean((b as { urgent?: boolean }).urgent) ? 1 : 0;
        if (ub !== ua) return ub - ua;
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      });
    } else {
      sorted.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    }
    return sorted;
  }, [allDocuments, filter, sortMode, mode]);

  const exportCsv = () => {
    if (!documents || documents.length === 0) {
      toast.error("Aucun courrier à exporter.");
      return;
    }
    try {
      const headers = [
        "Fichier",
        "Objet",
        "Statut",
        "Expéditeur",
        "Destinataire",
        "Tâches",
        "Date",
        "Taille (octets)",
      ];
      const rows = documents.map((d) => {
        const anyD = d as Record<string, unknown>;
        const created =
          typeof anyD.createdAt === "number"
            ? (anyD.createdAt as number)
            : typeof anyD._creationTime === "number"
              ? (anyD._creationTime as number)
              : Date.now();
        return [
          String(anyD.fileName ?? ""),
          String(anyD.objet ?? ""),
          String(anyD.publicRef ?? ""),
          String(anyD.status ?? ""),
          String(anyD.senderName ?? ""),
          String(anyD.recipientName ?? ""),
          Array.isArray(anyD.tasks)
            ? (anyD.tasks as string[]).join(" | ")
            : String(anyD.task ?? ""),
          new Date(created).toLocaleString("fr-FR"),
          anyD.size != null ? String(anyD.size) : "",
        ];
      });
      const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
      const csv = [headers, ...rows]
        .map((r) => r.map(esc).join(";"))
        .join("\r\n");
      const blob = new Blob(["\ufeff" + csv], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `scandoc-${mode}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 400);
      toast.success(`Export CSV : ${documents.length} ligne(s)`);
    } catch (e) {
      console.error(e);
      toast.error("Export impossible sur cet appareil.");
    }
  };


  return (
    <div className="space-y-5" data-scandoc-tour="docs-list">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <div className="flex size-9 items-center justify-center rounded-sm bg-brand-soft text-brand">
            {mode === "inbox" ? (
              <Inbox className="size-4" />
            ) : (
              <Send className="size-4" />
            )}
          </div>
          <div>
            <h2 className="sc-page-title">
              {mode === "inbox" ? "Courriers reçus" : "Courriers envoyés"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {mode === "inbox"
                ? "Reçus = non ouverts · À traiter = ouverts (à classer)."
                : "Courriers que vous avez émis — suivez leur état."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher (objet, tâche, nom…)"
              className="pl-9"
              data-scandoc-tour="docs-filters"
            />
          </div>
          <Button
            type="button"
            variant={showArchived ? "default" : "outline"}
            size="sm"
            className="shrink-0 gap-1.5"
            onClick={() => setShowArchived((v) => !v)}
            title={showArchived ? "Masquer les archives" : "Afficher les archives"}
          >
            <Archive className="size-3.5" />
            <span className="hidden sm:inline">Archives</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 gap-1.5"
            onClick={exportCsv}
            disabled={!documents || documents.length === 0}
            title="Exporter en CSV"
          >
            <Download className="size-3.5" />
            <span className="hidden sm:inline">Export CSV</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSortMode("recent")}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
            sortMode === "recent"
              ? "border-brand bg-brand text-primary-foreground"
              : "border-border bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          Plus récents
        </button>
        <button
          type="button"
          onClick={() => setSortMode("urgent")}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
            sortMode === "urgent"
              ? "border-brand bg-brand text-primary-foreground"
              : "border-border bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          Plus urgents
        </button>
        {FILTERS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => setFilter(entry.key)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              filter === entry.key
                ? "border-brand bg-brand text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:border-brand-sky/40 hover:text-foreground",
            )}
          >
            {entry.label}
            <span className="ml-1.5 opacity-70">{counts[entry.key] ?? 0}</span>
          </button>
        ))}
      </div>

      {documents === undefined ? (
        <MndptLoader size="section" />
      ) : documents.length === 0 ? (
        <EmptyState
          icon={mode === "inbox" ? Inbox : Send}
          title={
            showArchived
              ? "Aucun courrier archivé"
              : mode === "inbox"
                ? "Aucun courrier reçu"
                : "Aucun courrier envoyé"
          }
          description={
            showArchived
              ? "Les courriers archivés apparaîtront ici."
              : mode === "inbox"
                ? "Votre boîte de réception est vide."
                : "Aucun envoi pour le moment."
          }
          action={
            !showArchived && onCreate ? (
              <Button onClick={onCreate} className="gap-2">
                <Send className="size-4" />
                Nouveau courrier
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            {/* En-tête type maquette */}
            <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-3 border-b border-border bg-muted/40 px-4 py-2.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground md:grid">
              <span>Courrier</span>
              <span>{mode === "inbox" ? "Expéditeur" : "Destinataire"}</span>
              <span>Service / étape</span>
              <span className="text-right">Statut</span>
            </div>
            <ul className="divide-y divide-border">
              {documents.map((document) => {
                const counterpart =
                  mode === "inbox"
                    ? structureSender(document)
                    : structureRecipient(document);
                const subject =
                  (document.objet && document.objet.trim()) || document.fileName;
                const unread =
                  mode === "inbox" && document.status === "envoye";
                const urgent =
                  Boolean((document as { urgent?: boolean }).urgent) &&
                  document.status !== "traite";
                const ref =
                  (document.publicRef && String(document.publicRef).trim()) ||
                  null;
                const anyD = document as {
                  senderDepartmentName?: string;
                  recipientDepartmentName?: string;
                  status?: string;
                };
                const service =
                  mode === "inbox"
                    ? anyD.senderDepartmentName || "—"
                    : anyD.recipientDepartmentName || "—";
                const stepHint =
                  document.status === "envoye"
                    ? mode === "inbox"
                      ? "En attente de réception"
                      : "En attente de lecture"
                    : document.status === "consulte"
                      ? "Prise en charge"
                      : document.status === "en_cours"
                        ? "En traitement"
                        : document.status === "en_retard"
                          ? "Retard de traitement"
                          : document.status === "traite"
                            ? "Classé"
                            : "—";

                return (
                  <li key={document._id}>
                    <button
                      type="button"
                      onClick={() => onOpen(document._id)}
                      className={cn(
                        "grid w-full grid-cols-1 gap-2 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center md:gap-3",
                        unread && "bg-brand-soft/25",
                        document.archivedAt && "opacity-60",
                      )}
                    >
                      {/* Courrier */}
                      <div className="min-w-0">
                        {ref ? (
                          <p className="truncate text-[11px] font-bold text-brand">
                            {ref}
                          </p>
                        ) : null}
                        <p
                          className={cn(
                            "truncate text-sm text-foreground",
                            unread ? "font-semibold" : "font-medium",
                          )}
                        >
                          {subject}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {urgent ? (
                            <span className="mr-1.5 font-semibold text-red-600">
                              Urgent
                            </span>
                          ) : null}
                          {formatDateTime(document.createdAt)}
                        </p>
                        {mode === "inbox" &&
                        (document.tasks?.length || document.dueAt) ? (
                          <p className="mt-1 truncate text-[11px] font-medium text-brand">
                            {"👉 Attendu : "}
                            {document.tasks?.length
                              ? document.tasks.join(" · ")
                              : "Traitement"}
                            {document.dueAt
                              ? ` · avant le ${formatDateTime(document.dueAt)}`
                              : ""}
                          </p>
                        ) : null}
                      </div>

                      {/* Personne */}
                      <div className="flex min-w-0 items-center gap-2">
                        <div
                          className={cn(
                            "flex size-8 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                            unread
                              ? "bg-brand text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                          aria-hidden
                        >
                          {(counterpart || "?").slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">
                            {counterpart || "—"}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground md:hidden">
                            {service}
                          </p>
                        </div>
                      </div>

                      {/* Service / étape */}
                      <div className="hidden min-w-0 md:block">
                        <p className="truncate text-sm font-medium text-foreground">
                          {service}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {stepHint}
                        </p>
                      </div>

                      {/* Statut */}
                      <div className="flex md:justify-end">
                        <StatusBadge
                          asRecipient={mode === "inbox"}
                          status={
                            ([
                              "envoye",
                              "consulte",
                              "en_cours",
                              "en_retard",
                              "traite",
                            ].includes(String(document.status))
                              ? document.status
                              : "envoye") as
                              | "envoye"
                              | "consulte"
                              | "en_cours"
                              | "en_retard"
                              | "traite"
                          }
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-border px-4 py-2 text-right text-[11px] text-muted-foreground">
              {documents.length} courrier
              {documents.length > 1 ? "s" : ""}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
