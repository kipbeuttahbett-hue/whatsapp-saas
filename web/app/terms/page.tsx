import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, LegalPage, List, S } from "@/components/Legal";

export const metadata: Metadata = { title: "Terms of service" };

export default function Terms() {
  return (
    <LegalPage title="Terms of service" intro="These terms are the agreement between your business and Creatives Software for using JUZA. By creating an account you accept them on behalf of your business.">
      <S title="1. Who we are">
        <p>JUZA is a service of Creatives Software, Nairobi, Kenya ("we", "us"). Contact: <a className="text-brand" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      </S>
      <S title="2. What JUZA does">
        <p>JUZA connects to your business's WhatsApp number and replies to your customers automatically using the menu, questions, answers and settings you provide. It can pass chats to the staff numbers you add. Features depend on your plan, as shown on our pricing page.</p>
      </S>
      <S title="3. Your account">
        <List items={[
          "You must be at least 18 and allowed to act for the business.",
          "Keep your login details private. You're responsible for what happens in your account.",
          "Give us accurate business and contact details and keep them up to date.",
        ]} />
      </S>
      <S title="4. Plans, payment and renewal">
        <List items={[
          "Plans are paid in advance, monthly or yearly, in Kenya shillings, by M-Pesa or card through our payment provider, Paystack.",
          "We send a reminder 3 days before each renewal. If you saved a card for automatic renewal, we charge it on the renewal date.",
          "If a renewal isn't paid, your bot keeps working for 3 more days. After that it pauses until you pay.",
          "Upgrades take effect when paid. Downgrades take effect at your next renewal.",
          "You can cancel at any time. Your bot works until the end of the period you've paid for. We don't refund unused parts of a period, except where the law requires it.",
          "We'll give you at least 30 days' notice of any price change. It applies from your next renewal after the notice.",
          "Charges from Meta for advertising, and any WhatsApp or mobile data costs, are yours and are paid to those providers directly.",
        ]} />
      </S>
      <S title="5. How your WhatsApp number is connected">
        <p>JUZA links to your number as a linked device, in the same way as WhatsApp Web, through our messaging provider. This is not the official WhatsApp Business API. WhatsApp may limit, log out or ban numbers that break its rules or that it considers automated.</p>
        <List items={[
          "You must follow WhatsApp's terms and policies.",
          "JUZA does not send bulk or broadcast messages. It only replies to people who message you, plus the follow-ups and reminders your plan includes.",
          "We can't guarantee that WhatsApp won't restrict your number, and we aren't responsible if it does. Keep the linked phone charged and online.",
        ]} />
      </S>
      <S title="6. Acceptable use">
        <p>You must not use JUZA to:</p>
        <List items={[
          "send spam or messages to people who haven't contacted you or have asked you to stop;",
          "sell illegal goods or services, or mislead or defraud anyone;",
          "harass, threaten or discriminate against anyone;",
          "collect sensitive personal data (such as health information or ID numbers) through the bot unless you have a lawful basis and tell customers why;",
          "try to break, overload or get around the security of the service.",
        ]} />
        <p>We may pause or close an account that breaks these rules. Where we can, we'll tell you first and give you a chance to fix the problem.</p>
      </S>
      <S title="7. Your content and your customers">
        <p>You're responsible for the answers, prices and information you put into the bot and for how you treat your customers. You keep ownership of your content and your customers' data. You allow us to use it only to run JUZA for you, as set out in our <Link className="text-brand" href="/dpa">data processing agreement</Link>.</p>
      </S>
      <S title="8. Personal data">
        <p>For your customers' data, your business is the data controller and we are your data processor under the Kenya Data Protection Act, 2019. Our <Link className="text-brand" href="/dpa">data processing agreement</Link> forms part of these terms. How we handle your own account data is explained in our <Link className="text-brand" href="/privacy">privacy notice</Link>.</p>
      </S>
      <S title="9. Availability and support">
        <p>We work to keep JUZA running at all times but can't promise it will never be interrupted, for example during maintenance or when WhatsApp, our hosting or our providers have problems. Contact us at the email above for help.</p>
      </S>
      <S title="10. Liability">
        <p>JUZA is provided as it is. As far as the law allows, we aren't liable for indirect losses such as lost sales or profits, and our total liability to you is limited to the fees you paid us in the 3 months before the claim. Nothing in these terms limits liability that can't be limited by law.</p>
      </S>
      <S title="11. Ending the agreement">
        <p>You can cancel from Settings at any time. We may end the service with 30 days' notice, or straight away if you seriously break these terms. After your account ends, we delete your data as described in the data processing agreement.</p>
      </S>
      <S title="12. Changes and law">
        <p>We may update these terms. We'll tell you about important changes at least 14 days before they apply. These terms are governed by the laws of Kenya, and the courts of Kenya have jurisdiction.</p>
      </S>
    </LegalPage>
  );
}
