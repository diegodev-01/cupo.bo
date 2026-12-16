import { Badge } from "@/components/ui/badge";

/**
 * Title row of a group page: the group name and the viewer's role. The name wraps (long names,
 * no spaces) and the badge stays vertically centered on the first line. `children` render
 * below the title row (for example the invite link card). `actions` sit at the end of the title
 * row (for example the group options menu).
 */
export function GroupHeader({
  groupName,
  role,
  archived = false,
  actions,
  children,
}: {
  groupName: string;
  role: "LEADER" | "MEMBER";
  archived?: boolean;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="min-w-0 max-w-full break-words text-2xl font-bold">
          {groupName}
        </h1>
        <Badge variant={role === "LEADER" ? "default" : "secondary"}>
          {role === "LEADER" ? "Líder" : "Miembro"}
        </Badge>
        {archived && <Badge variant="outline">Archivado</Badge>}
        {actions && <div className="ml-auto shrink-0">{actions}</div>}
      </div>
      {children}
    </header>
  );
}
