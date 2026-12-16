"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { MemberGroupOptionsMenu } from "@/components/GroupOptionsMenu";
import { servicesLabel } from "@/components/GroupSummaryCards";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { DashboardGroup } from "@/lib/billing/types";

/**
 * List item (`<li>`) of a group the viewer belongs to as a member.
 *
 * The card is not wrapped in a link, because it holds a button. The group name is the link and
 * its `::after` stretches over the card, so the whole card still opens the group. The options
 * button sits above that layer (`relative z-10`). Tab order: name link, then options button.
 *
 * After leaving, the item is hidden at once (`hidden`, not unmounted, so the open dialog can
 * finish closing); the Server Action's revalidation then drops it from the list.
 */
export function MemberGroupListItem({ group }: { group: DashboardGroup }) {
  const [left, setLeft] = useState(false);
  const itemRef = useRef<HTMLLIElement>(null);
  const upToDate = group.myPendingCount === 0;

  const handleLeft = () => {
    setLeft(true);
    // The button disappears with the card: send the focus to the heading of the list.
    const heading =
      itemRef.current?.closest("section")?.querySelector<HTMLElement>("h2") ?? null;
    if (heading) heading.tabIndex = -1;
    return heading;
  };

  return (
    <li ref={itemRef} hidden={left}>
      <Card className="relative h-full transition-colors hover:bg-accent">
        <CardHeader className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="min-w-0 break-words text-lg">
              <Link
                href={`/dashboard/groups/${group.groupId}`}
                className="rounded-sm after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {group.groupName}
              </Link>
            </CardTitle>
            <MemberGroupOptionsMenu
              groupId={group.groupId}
              groupName={group.groupName}
              label={`Opciones del grupo ${group.groupName}`}
              buttonVariant="ghost"
              buttonClassName="relative z-10 -mr-2 -mt-2 h-8 w-8 shrink-0"
              onLeft={handleLeft}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {servicesLabel(group.servicesCount)}
            </p>
            <Badge variant={upToDate ? "secondary" : "default"}>
              {upToDate
                ? "Al día"
                : group.myPendingCount === 1
                  ? "1 pago pendiente"
                  : `${group.myPendingCount} pagos pendientes`}
            </Badge>
          </div>
        </CardHeader>
      </Card>
    </li>
  );
}
