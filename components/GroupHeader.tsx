import { Badge } from "@/components/ui/badge";

/**
 * Title row of a group page: the group name and the viewer's role. The name wraps (long names,
 * no spaces) and the badge stays vertically centered on the first line. `children` render
 * below the title row (for example the invite link card).
 */
export function GroupHeader({
  groupName,
  role,
  children,
}: {
  groupName: string;
  role: "LEADER" | "MEMBER";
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
      </div>
      {children}
    </header>
  );
}
