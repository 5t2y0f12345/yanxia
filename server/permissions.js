export const permissionDefinitions = {
  content: "公共内容管理",
  review: "投稿审核",
  categories: "场景分类管理",
  users: "查看用户",
  audit: "操作记录",
  feedback: "用户反馈管理",
};
export function hasPermission(user, key) {
  return (
    !!user &&
    (user.role === "superadmin" ||
      (user.role === "admin" && user.permissions?.includes(key)))
  );
}
export function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    permissions: JSON.parse(u.permissions || "[]"),
    mustChangePassword: !!u.must_change,
  };
}
