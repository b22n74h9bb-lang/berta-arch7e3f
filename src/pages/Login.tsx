import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { oauthMessage } from "@contracts/oauth";

function oauthReasonFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("oauth");
}

export default function Login() {
  const notice = oauthMessage(oauthReasonFromLocation());
  return (
    <div className="min-h-screen flex items-center justify-center">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle>Welcome</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          {notice ? (
            <p className="text-sm text-muted-foreground text-center" role="status">
              {notice}
            </p>
          ) : null}
          <Button className="w-full" size="lg" onClick={() => {
            window.location.href = "/api/oauth/kimi";
          }}>
            Sign in with Kimi
          </Button>
          <Button className="w-full" size="lg" variant="outline" onClick={() => {
            window.location.href = "/api/oauth/github";
          }}>
            Sign in with GitHub
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
