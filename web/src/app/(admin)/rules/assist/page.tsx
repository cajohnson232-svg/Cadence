// "Other Restrictions" became the describe-a-rule screen (Rules > New rule); old links land there.
import { redirect } from "next/navigation";

export default function Assist() {
  redirect("/rules/new");
}
