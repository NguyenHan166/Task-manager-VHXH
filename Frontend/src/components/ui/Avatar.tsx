import { useEffect, useState } from "react";
import { cn, sanitizeAvatarUrl } from "../../shared/utils";
import type { User } from "../../shared/data-contract";

export interface UserAvatarProps {
  user?: User | null;
  name?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  showRoleBadge?: boolean;
}

export function UserAvatar({
  user,
  name,
  size = "md",
  className,
  showRoleBadge = false,
}: UserAvatarProps) {
  const displayName = user?.displayName || name || "Người dùng";
  const avatarUrl = sanitizeAvatarUrl(user?.avatarUrl);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const initials = displayName
    .split(" ")
    .filter(Boolean)
    .slice(-2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();

  const sizeStyles = {
    sm: "w-7 h-7 text-xs",
    md: "w-9 h-9 text-sm",
    lg: "w-11 h-11 text-base",
  };

  const isManager = user?.role === "MANAGER";
  const isSystemAdmin = user?.role === "SYSTEM_ADMIN";
  const isDeputy = user?.role === "DEPUTY_MANAGER";

  const defaultRoleTitle = isSystemAdmin
    ? "Quản trị hệ thống"
    : isManager
    ? "Trưởng phòng"
    : isDeputy
    ? "Phó phòng"
    : "Chuyên viên";

  return (
    <div className="relative inline-block shrink-0">
      <div
        className={cn(
          "rounded-full overflow-hidden flex items-center justify-center font-semibold select-none border border-border shadow-xs",
          isSystemAdmin
            ? "bg-violet-700 text-white"
            : isManager
            ? "bg-teal-700 text-white"
            : isDeputy
            ? "bg-indigo-700 text-white"
            : "bg-slate-200 text-slate-700",
          sizeStyles[size],
          className
        )}
        title={`${displayName} (${user?.jobTitle || defaultRoleTitle})`}
      >
        {avatarUrl && !imageFailed ? (
          <img
            src={avatarUrl}
            alt={displayName}
            onError={() => setImageFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          initials
        )}
      </div>
      {showRoleBadge && user && (
        <span
          className={cn(
            "absolute -bottom-1 -right-1 text-[9px] font-bold px-1 rounded-full border",
            isSystemAdmin
              ? "bg-violet-600 text-white border-white"
              : isManager
              ? "bg-emerald-600 text-white border-white"
              : isDeputy
              ? "bg-indigo-600 text-white border-white"
              : "bg-slate-600 text-white border-white"
          )}
        >
          {isSystemAdmin ? "AD" : isManager ? "TP" : isDeputy ? "PP" : "CV"}
        </span>
      )}
    </div>
  );
}
