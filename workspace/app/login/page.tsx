import LoginForm from "@/components/LoginForm";
export const dynamic = "force-dynamic";
export default function LoginPage() {
  return (
    <div>
      <h1>登录合成账号</h1>
      <p className="lead">本工程不接真实身份系统。选择一个合成账号即可体验不同角色的页面与操作结果；权限仍由服务端逐动作校验。</p>
      <LoginForm />
    </div>
  );
}
