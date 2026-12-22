// "Other Restrictions" became the describe-a-rule screen (Rules > New rule); old links land there.
import { redirect } from "@/lib/nav";

export default function Assist() {
  redirect("/rules/new");
}
