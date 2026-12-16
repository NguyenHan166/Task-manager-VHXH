import { useState, useEffect, useRef } from "react";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, isMockMode } from "../../shared/repository";
import {
  Breadcrumb,
  PageHeader,
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  UserAvatar,
  useToast,
} from "../../components/ui";
import { formatDateTimeVN } from "../../shared/datetime";
import { sanitizeAvatarUrl } from "../../shared/utils";
import {
  CheckCircle2,
  Edit2,
  AlertTriangle,
  KeyRound,
  Phone,
  Building2,
  Mail,
  Upload,
  Trash2,
  Eye,
  EyeOff,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { ZaloPreferences } from "../notifications/ZaloPreferences";
import { EmailPreferences } from "../notifications/EmailPreferences";

const MAX_AVATAR_FILE_BYTES = 5 * 1024 * 1024;
const MAX_AVATAR_DATA_URL_LENGTH = 131072;

async function resizeAvatarImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
    throw new Error("Chỉ hỗ trợ ảnh định dạng PNG, JPG, WebP hoặc GIF.");
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    throw new Error("Dung lượng ảnh gốc không được vượt quá 5 MB.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Không thể đọc tệp ảnh này."));
      element.src = objectUrl;
    });

    const size = 160;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ xử lý ảnh.");

    const minSide = Math.min(img.naturalWidth || size, img.naturalHeight || size);
    const sx = ((img.naturalWidth || size) - minSide) / 2;
    const sy = ((img.naturalHeight || size) - minSide) / 2;
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

    for (const quality of [0.85, 0.7, 0.55]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH) {
        return dataUrl;
      }
    }
    throw new Error("Ảnh sau khi nén vẫn vượt quá kích thước cho phép.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function ProfilePage() {
  const { currentUser, isManager, isSystemAdmin, isDeputy, isLeader, users, switchUser, updateCurrentUser, clearSession, logout } = useSession();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [displayName, setDisplayName] = useState(currentUser?.displayName || "");
  const [jobTitle, setJobTitle] = useState(currentUser?.jobTitle || "");
  const [department, setDepartment] = useState(currentUser?.department || "");
  const [phoneNumber, setPhoneNumber] = useState(currentUser?.phoneNumber || "");
  const [avatarUrl, setAvatarUrl] = useState(currentUser?.avatarUrl || "");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState("");

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isEditOpen && !isSaving) {
        setIsEditOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isEditOpen, isSaving]);

  const handleOpenEdit = () => {
    setDisplayName(currentUser?.displayName || "");
    setJobTitle(currentUser?.jobTitle || "");
    setDepartment(currentUser?.department || "");
    setPhoneNumber(currentUser?.phoneNumber || "");
    setAvatarUrl(currentUser?.avatarUrl || "");
    setError("");
    setIsEditOpen(true);
  };

  const handleAvatarFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    try {
      const resizedDataUrl = await resizeAvatarImage(file);
      setAvatarUrl(resizedDataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể tải ảnh đại diện.");
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    const cleanDisplayName = displayName.trim();
    const cleanJobTitle = jobTitle.trim();
    const cleanDepartment = department.trim();
    const cleanPhoneNumber = phoneNumber.trim();
    const cleanAvatarUrl = avatarUrl.trim();

    if (!cleanDisplayName) {
      setError("Họ và tên không được để trống");
      return;
    }
    const safeAvatarUrl = cleanAvatarUrl ? sanitizeAvatarUrl(cleanAvatarUrl) : null;
    if (cleanAvatarUrl && !safeAvatarUrl) {
      setError("Ảnh đại diện phải là URL http(s) hợp lệ hoặc ảnh được tải lên.");
      return;
    }

    setError("");
    setIsSaving(true);
    try {
      if (isMockMode) {
        const updated = await workspaceRepository.updateUser(
          currentUser.id,
          {
            displayName: cleanDisplayName,
            jobTitle: cleanJobTitle,
            department: cleanDepartment,
            phoneNumber: cleanPhoneNumber,
            avatarUrl: cleanAvatarUrl || null,
          },
          currentUser.id
        );
        updateCurrentUser(updated);
      } else {
        const updated = await workspaceRepository.updateOwnProfile({
          displayName: cleanDisplayName,
          jobTitle: cleanJobTitle,
          department: cleanDepartment || null,
          phoneNumber: cleanPhoneNumber || null,
          avatarUrl: cleanAvatarUrl || null,
        });
        updateCurrentUser(updated);
      }
      showToast("Cập nhật thông tin hồ sơ thành công", "success");
      setIsEditOpen(false);
    } catch (err: any) {
      setError(err.message || "Lỗi khi cập nhật hồ sơ");
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError("");

    if (!currentPassword) {
      setPasswordError("Vui lòng nhập mật khẩu hiện tại.");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("Mật khẩu mới phải có ít nhất 8 ký tự.");
      return;
    }
    if (!/[0-9]/.test(newPassword)) {
      setPasswordError("Mật khẩu mới phải có ít nhất một chữ số.");
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError("Mật khẩu mới phải khác mật khẩu hiện tại.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Xác nhận mật khẩu mới không khớp.");
      return;
    }

    setIsChangingPassword(true);
    try {
      await workspaceRepository.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      if (isMockMode) {
        showToast("Đã kiểm tra đổi mật khẩu ở chế độ dữ liệu mẫu.", "success");
      } else {
        showToast("Đổi mật khẩu thành công. Vui lòng đăng nhập lại.", "success");
        clearSession();
        navigate("/login", { replace: true });
      }
    } catch (err: any) {
      const message = typeof err?.message === "string" ? err.message : "";
      if (message === "Current password is incorrect") {
        setPasswordError("Mật khẩu hiện tại không đúng.");
      } else {
        setPasswordError(message || "Không thể đổi mật khẩu.");
      }
    } finally {
      setIsChangingPassword(false);
    }
  };

  const previewUser = currentUser
    ? {
        ...currentUser,
        displayName: displayName.trim() || currentUser.displayName,
        avatarUrl: avatarUrl.trim() || null,
      }
    : null;

  return (
      <div className="space-y-6 max-w-4xl mx-auto">
        <Breadcrumb items={[{ label: "Hồ sơ cá nhân" }]} />

        <PageHeader
          title="Hồ sơ tài khoản"
          subtitle="Thông tin tài khoản, liên hệ, ảnh đại diện và bảo mật trong hệ thống."
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenEdit}
              className="gap-1.5 shadow-2xs font-medium"
            >
              <Edit2 className="w-3.5 h-3.5" />
              Sửa hồ sơ
            </Button>
          }
        />

        {!isMockMode && currentUser && !isSystemAdmin && (
          <>
            <ZaloPreferences key={`zalo-${currentUser.id}`} />
            <EmailPreferences key={`email-${currentUser.id}`} />
          </>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Avatar & Summary Card */}
          <Card className="text-center p-6 space-y-4 h-fit">
            <div className="flex justify-center">
              <UserAvatar user={currentUser} size="lg" className="w-20 h-20 text-xl" showRoleBadge />
            </div>
            <div>
              <h3 className="font-bold text-lg text-text-primary">
                {currentUser?.displayName}
              </h3>
              <p className="text-xs text-text-muted mt-0.5">{currentUser?.jobTitle || "Chưa cập nhật chức danh"}</p>
              <div className="mt-2.5">
                <span
                  className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${
                    isSystemAdmin
                      ? "bg-violet-100 text-violet-800 border border-violet-200"
                      : isManager
                      ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      : isDeputy
                      ? "bg-indigo-100 text-indigo-800 border border-indigo-200"
                      : "bg-blue-100 text-blue-800 border border-blue-200"
                  }`}
                >
                  {isSystemAdmin ? "Quản trị hệ thống" : isManager ? "Trưởng phòng" : isDeputy ? "Phó phòng" : "Chuyên viên"}
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-border text-xs text-text-muted space-y-1.5 text-left">
              <div className="flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 shrink-0 text-text-muted" />
                <code className="font-mono text-brand-700 truncate">{currentUser?.username}</code>
              </div>
              <div className="flex items-center gap-2">
                <Building2 className="w-3.5 h-3.5 shrink-0 text-text-muted" />
                <span>{currentUser?.department || "Chưa cập nhật phòng ban"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Phone className="w-3.5 h-3.5 shrink-0 text-text-muted" />
                <span>{currentUser?.phoneNumber || "Chưa cập nhật số điện thoại"}</span>
              </div>
              <div className="pt-1 border-t border-border/60 space-y-1">
                <div>Trạng thái: <span className="text-emerald-700 font-semibold">Đang hoạt động</span></div>
                <div>Ngày tạo tài khoản: {formatDateTimeVN(currentUser?.createdAt)}</div>
              </div>
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenEdit}
                className="w-full gap-1.5"
              >
                <Edit2 className="w-3.5 h-3.5" />
                Chỉnh sửa thông tin
              </Button>
              {isMockMode ? (
                <Link to="/login">
                  <Button variant="ghost" size="sm" className="w-full text-xs text-text-muted">Chọn tài khoản khác</Button>
                </Link>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs text-text-muted"
                  onClick={async () => {
                    await logout();
                    window.location.assign("/login");
                  }}
                >
                  Đăng xuất
                </Button>
              )}
            </div>
          </Card>

          {/* Details, Password & Role/Demo Cards */}
          <div className="md:col-span-2 space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle>Thông tin cá nhân & Liên hệ</CardTitle>
                <Button variant="ghost" size="sm" onClick={handleOpenEdit} className="gap-1.5 text-xs">
                  <Edit2 className="w-3.5 h-3.5" />
                  Cập nhật
                </Button>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <dt className="text-text-muted font-medium">Họ và tên hiển thị</dt>
                    <dd className="mt-1 font-semibold text-text-primary">{currentUser?.displayName || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-text-muted font-medium">Email công vụ</dt>
                    <dd className="mt-1 font-mono text-text-primary break-all">{currentUser?.username || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-text-muted font-medium">Chức danh công việc</dt>
                    <dd className="mt-1 text-text-primary">{currentUser?.jobTitle || "Chưa cập nhật"}</dd>
                  </div>
                  <div>
                    <dt className="text-text-muted font-medium">Phòng ban</dt>
                    <dd className="mt-1 text-text-primary">{currentUser?.department || "Chưa cập nhật"}</dd>
                  </div>
                  <div>
                    <dt className="text-text-muted font-medium">Số điện thoại</dt>
                    <dd className="mt-1 text-text-primary">{currentUser?.phoneNumber || "Chưa cập nhật"}</dd>
                  </div>
                  <div>
                    <dt className="text-text-muted font-medium">Đăng nhập gần nhất</dt>
                    <dd className="mt-1 text-text-primary">
                      {currentUser?.lastLoginAt ? formatDateTimeVN(currentUser.lastLoginAt) : "Chưa ghi nhận"}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-brand-700" />
                  Đổi mật khẩu
                </CardTitle>
                <button
                  type="button"
                  onClick={() => setShowPasswords((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text-primary"
                >
                  {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showPasswords ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                </button>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleChangePassword} className="space-y-3 text-xs">
                  {passwordError && (
                    <div role="alert" className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-danger font-medium flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      {passwordError}
                    </div>
                  )}
                  <div>
                    <label htmlFor="profile-current-password" className="block font-semibold text-text-secondary mb-1">
                      Mật khẩu hiện tại <span className="text-danger">*</span>
                    </label>
                    <input
                      id="profile-current-password"
                      type={showPasswords ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="profile-new-password" className="block font-semibold text-text-secondary mb-1">
                        Mật khẩu mới <span className="text-danger">*</span>
                      </label>
                      <input
                        id="profile-new-password"
                        type={showPasswords ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="profile-confirm-password" className="block font-semibold text-text-secondary mb-1">
                        Xác nhận mật khẩu mới <span className="text-danger">*</span>
                      </label>
                      <input
                        id="profile-confirm-password"
                        type={showPasswords ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-text-muted">
                    Mật khẩu mới phải có ít nhất 8 ký tự và chứa ít nhất 1 chữ số. Sau khi đổi mật khẩu, bạn sẽ cần đăng nhập lại.
                  </p>
                  <div className="pt-1 flex justify-end">
                    <Button type="submit" variant="primary" size="sm" isLoading={isChangingPassword}>
                      Cập nhật mật khẩu
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            {isMockMode && (
              <Card>
                <CardHeader>
                  <CardTitle>Quyền hạn & Phạm vi xử lý</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs leading-relaxed">
                  {isLeader ? (
                    <ul className="space-y-2 text-text-secondary">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Quản trị & Giao việc:</strong> Trưởng phòng và Phó phòng có thể giao công việc cho một hoặc nhiều chuyên viên, đính kèm tài liệu và phát hành.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Phê duyệt kết quả:</strong> Xem xét các báo cáo kết quả nộp, duyệt hoàn thành công việc hoặc trả lại yêu cầu bổ sung.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Phê duyệt đề nghị:</strong> Phê duyệt yêu cầu gia hạn thời hạn hoặc chuyển đổi người chủ trì.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Xem báo cáo KPI:</strong> Xem báo cáo điều hành toàn diện của đơn vị với số liệu thống kê chuẩn và xuất tệp CSV.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Quản trị nhân sự:</strong> Thêm tài khoản thành viên mới, phân quyền và khóa/mở khóa tài khoản chuyên viên.</span>
                      </li>
                    </ul>
                  ) : (
                    <ul className="space-y-2 text-text-secondary">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                        <span><strong>Thực hiện công việc:</strong> Cập nhật tiến độ, báo cáo vướng mắc và nộp báo cáo kết quả nhiệm vụ được giao.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                        <span><strong>Nhận công việc:</strong> Xem tài liệu đính kèm, cùng thực hiện với các đồng nghiệp, cập nhật tiến độ và nộp kết quả.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                        <span><strong>Đề nghị gia hạn:</strong> Gửi yêu cầu xin gia hạn nộp hoặc xin đổi người chủ trì lên Trưởng phòng khi cần.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                        <span><strong>Xem thống kê cá nhân:</strong> Xem khối lượng công việc và tỷ lệ hoàn thành đúng hạn của chính mình.</span>
                      </li>
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Quick Switch Accounts List (Mock Mode) */}
            {isMockMode && (
              <Card>
                <CardHeader>
                  <CardTitle>Chuyển đổi nhanh tài khoản demo</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {users.map((u) => {
                      const isSelected = u.id === currentUser?.id;
                      const isLocked = u.status !== "ACTIVE";
                      return (
                        <button
                          key={u.id}
                          disabled={isLocked}
                          onClick={() => !isLocked && switchUser(u.id)}
                          className={`p-2.5 rounded-btn border text-left flex items-center justify-between transition-colors ${
                            isSelected
                              ? "bg-brand-50 border-brand-700 text-brand-800 font-semibold"
                              : isLocked
                              ? "bg-slate-50 border-border opacity-50 cursor-not-allowed text-text-muted"
                              : "bg-surface border-border hover:bg-slate-50 text-text-primary"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <UserAvatar user={u} size="sm" />
                            <div>
                              <div className="flex items-center gap-1">
                                <span>{u.displayName}</span>
                                {isLocked && (
                                  <span className="text-[10px] text-danger font-normal">(Đã khóa)</span>
                                )}
                              </div>
                              <div className="text-[10px] text-text-muted">{u.jobTitle}</div>
                            </div>
                          </div>
                          {isSelected && (
                            <span className="text-[10px] bg-brand-700 text-white px-2 py-0.5 rounded-full font-medium">
                              Đang dùng
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>

        {/* Modal Chỉnh sửa hồ sơ cá nhân */}
        {isEditOpen && (
          <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="modal-edit-profile-title"
              className="bg-surface rounded-card border border-border shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <Edit2 className="w-5 h-5 text-brand-700" />
                  <h3 id="modal-edit-profile-title" className="font-bold text-base text-text-primary">
                    Chỉnh sửa hồ sơ cá nhân
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditOpen(false)}
                  aria-label="Đóng"
                  className="text-text-muted hover:text-text-primary p-1 rounded-md transition-colors focus:ring-2 focus:ring-brand-700"
                >
                  ✕
                </button>
              </div>

              {error && (
                <div role="alert" className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-danger font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {error}
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">
                    Ảnh đại diện
                  </label>
                  <div className="flex items-center gap-3 p-2.5 rounded-btn border border-border bg-slate-50/60">
                    <UserAvatar user={previewUser} size="lg" className="w-12 h-12 text-sm" />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <input
                          ref={avatarFileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          onChange={handleAvatarFileSelected}
                          className="hidden"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => avatarFileInputRef.current?.click()}
                          className="gap-1.5 text-xs"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Chọn ảnh từ máy
                        </Button>
                        {avatarUrl.trim() && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setAvatarUrl("")}
                            className="gap-1 text-xs text-danger"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Xóa ảnh
                          </Button>
                        )}
                      </div>
                      <input
                        type="url"
                        value={avatarUrl.startsWith("data:") ? "" : avatarUrl}
                        onChange={(e) => setAvatarUrl(e.target.value)}
                        placeholder={
                          avatarUrl.startsWith("data:")
                            ? "Đang dùng ảnh tải từ máy (hoặc dán URL http/https mới)"
                            : "Hoặc dán đường dẫn ảnh (https://...)"
                        }
                        className="w-full h-8 px-2.5 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-text-secondary mb-1">
                    Tên đăng nhập (Bất biến)
                  </label>
                  <input
                    type="text"
                    disabled
                    value={currentUser?.username}
                    className="w-full h-9 px-3 rounded-btn bg-slate-50 border border-border text-xs font-mono text-text-muted cursor-not-allowed"
                  />
                </div>

                <div>
                  <label htmlFor="profile-edit-display-name" className="block font-semibold text-text-secondary mb-1">
                    Họ và tên hiển thị <span className="text-danger">*</span>
                  </label>
                  <input
                    id="profile-edit-display-name"
                    type="text"
                    required
                    maxLength={120}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="profile-edit-job-title" className="block font-semibold text-text-secondary mb-1">
                    Chức danh công việc
                  </label>
                  <input
                    id="profile-edit-job-title"
                    type="text"
                    maxLength={120}
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="profile-edit-department" className="block font-semibold text-text-secondary mb-1">
                    Phòng ban
                  </label>
                  <input
                    id="profile-edit-department"
                    type="text"
                    maxLength={120}
                    placeholder="Ví dụ: Phòng Nghiệp vụ"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="profile-edit-phone" className="block font-semibold text-text-secondary mb-1">
                    Số điện thoại
                  </label>
                  <input
                    id="profile-edit-phone"
                    type="tel"
                    maxLength={40}
                    placeholder="Ví dụ: 0912345678"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    className="w-full h-9 px-3 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                  />
                  <p className="mt-1 text-xs text-text-muted">Bạn có thể đăng nhập bằng số điện thoại Việt Nam bắt đầu bằng 0 hoặc +84. Máy lẻ chỉ dùng để liên hệ.</p>
                </div>

                <div className="pt-3 flex items-center justify-end gap-2 border-t border-border">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditOpen(false)}
                  >
                    Hủy
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    isLoading={isSaving}
                  >
                    Lưu thông tin
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
  );
}
