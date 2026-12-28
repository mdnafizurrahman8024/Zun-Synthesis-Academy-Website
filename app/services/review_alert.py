"""One email to the owner when somebody leaves a comment on this site or on pranimedix.app, or pays in PoultryMedix.

The database calls /api/review-alert with a one-time token (supabase/reviews_courses_photos_upgrade.sql). The comment itself
is read back from that database with the token, so nobody can use the address to send text of their own.
"""

from __future__ import annotations

from email.message import EmailMessage
from email.utils import formataddr
import json
import logging
from urllib import request as urlrequest
from uuid import UUID

from app.services import mailer

logger = logging.getLogger(__name__)

# Both keys are the public browser keys that the pages already carry.
SITES = {
    "pranimedix": {
        "label": "PraniMedix",
        "db": "https://gilwajqvcbtzfzrcweug.supabase.co",
        "key": "sb_publishable_D4ltzYkfPvhnG8kfQii80g_dr2BZV7A",
        "to": lambda: "pranimedix@gmail.com",
        "where": "https://pranimedix.app/admin/#reviews",
    },
    "zsa": {
        "label": "Zun Synthesis Academy",
        "db": "https://beqynrzrrmsklldivodc.supabase.co",
        "key": "sb_publishable_boE13aqZoofpEDfJQieSlQ_mPJhJx2H",
        "to": mailer.contact_recipient,
        "where": "https://www.zunsynthesisacademy.me/ (Admin > Reviews)",
    },
}
SITES["pranimedix-payment"] = {**SITES["pranimedix"], "rpc": "read_payment_alert", "where": "https://pranimedix.app/admin/#payments"}
METHODS = {"bkash": "bKash", "nagad": "Nagad", "rocket": "Rocket", "bank": "Bank"}
REASONS = {
    "words": "It may contain abuse.",
    "contact": "It has a link, an email address or a phone number.",
    "advert": "It looks like an advert.",
    "repeat": "The same text was sent before.",
    "nonsense": "It looks meaningless.",
    "edited": "You took it down before, and its writer has changed it since.",
}


def read_review(site: dict, token: UUID) -> dict | None:
    call = urlrequest.Request(
        f"{site['db']}/rest/v1/rpc/{site.get('rpc', 'read_review_alert')}",
        data=json.dumps({"p_token": str(token)}).encode(),
        headers={"apikey": site["key"], "content-type": "application/json"},
        method="POST",
    )
    with urlrequest.urlopen(call, timeout=10) as answer:
        found = json.loads(answer.read().decode() or "null")
    return found if isinstance(found, dict) else None


def build_message(site: dict, review: dict) -> EmailMessage:
    shown = bool(review.get("shown"))
    rating = review.get("rating")
    picture = bool(review.get("picture"))
    edited = bool(review.get("edited"))
    lines = [
        "This comment is on the site now. If it is abusive or has nothing to do with us, take it down in the admin panel."
        if shown
        else "This comment is NOT on the site. It waits for your decision. " + REASONS.get(review.get("held_for"), ""),
        *(["It has a picture. Please look at it in the admin panel."] if picture else []),
        *(["This is a changed version of an earlier comment."] if edited else []),
        "",
        f"Name: {review.get('name') or 'not given'}",
        f"About: {review.get('about') or '-'}",
        f"Place: {review.get('place') or '-'}",
        f"Rating: {rating}/5" if rating else "Rating: none",
        "",
        review.get("comment") or "(no comment, only a rating)",
        "",
        f"Admin panel: {site['where']}",
    ]
    mail = EmailMessage(policy=mailer._MAIL_POLICY)
    mail["Subject"] = f"{site['label']}: " + (
        "a comment waits for your decision" if not shown
        else "a comment was changed" if edited
        else "new comment on the site"
    )
    mail["From"] = formataddr(("Zun Synthesis Academy", mailer.from_address()))
    mail["To"] = site["to"]()
    mail.set_content("\n".join(lines))
    return mail


def build_payment_message(site: dict, pay: dict) -> EmailMessage:
    """A payment waits for the owner, or the receiving numbers were changed."""
    if pay.get("kind") == "settings":
        subject = "পেমেন্টের নম্বর বা ফি বদলানো হয়েছে"
        lines = [
            "অ্যাডমিন প্যানেল থেকে টাকা পাওয়ার নম্বর, ব্যাংকের তথ্য বা ফি বদলানো হয়েছে।",
            "এটি আপনি না করে থাকলে এখনই প্যানেলে ঢুকে নম্বরগুলো ঠিক করুন এবং Google অ্যাকাউন্টের পাসওয়ার্ড বদলান।",
            "",
            f"অ্যাডমিন: {site['where']}",
        ]
    elif pay.get("kind") == "refund":
        subject = f"৳{pay.get('amount')} টাকা ফেরত দিতে হবে, {pay.get('refund_due_on') or '-'}-এর মধ্যে"
        lines = [
            "একটি বুকিং বাতিল হয়েছে, টাকা আগেই নেওয়া ছিল। ৭ কর্মদিবসের মধ্যে টাকা ফেরত পাঠান।",
            "",
            f"কোথায় পাঠাবেন: {pay.get('refund_to') or '-'}",
            f"শেষ তারিখ: {pay.get('refund_due_on') or '-'}",
            f"কারণ: {pay.get('reason') or '-'}",
            "",
            f"এসেছিল: {METHODS.get(pay.get('method'), '-')}, {pay.get('sender') or '-'}, TrxID {pay.get('trx')}",
            f"বুকিং: {pay.get('booking')}",
            f"নাম: {pay.get('caller') or '-'}",
            "",
            f"টাকা পাঠানোর পর TrxID এখানে লিখুন: {site['where'].split('#')[0]}#refunds",
        ]
    else:
        cancelled = pay.get("kind") == "cancelled"
        subject = (
            f"৳{pay.get('amount')} পেমেন্টের বুকিং বাতিল হয়েছে, টাকা এসেছে কি না দেখুন"
            if cancelled
            else f"৳{pay.get('amount')} পেমেন্ট আপনার অনুমোদনের অপেক্ষায়"
        )
        lines = [
            *(["বুকিংটি তিনি বাতিল করেছেন। টাকা এসে থাকলে প্যানেলে “টাকা এসেছে, ফেরত দেব” চাপুন, না এলে “টাকা আসেনি”।", ""] if cancelled else []),
            f"৳{pay.get('amount')} পেয়েছেন কি না, আপনার {METHODS.get(pay.get('method'), 'অ্যাকাউন্ট')} অ্যাপ বা এসএমএসে মিলিয়ে দেখুন।" + ("" if cancelled else " তারপর অনুমোদন বা বাতিল করুন।"),
            "",
            f"TrxID: {pay.get('trx')}",
            f"যেখান থেকে পাঠানো: {pay.get('sender') or '-'}",
            f"মাধ্যম: {METHODS.get(pay.get('method'), '-')}",
            "",
            *(
                [f"কোর্স: {pay['course']}"]
                if pay.get("course")
                else [f"বুকিং: {pay.get('booking')}", f"নাম: {pay.get('caller') or '-'}", f"ভেট: {pay.get('doctor') or '-'}", f"সময়: {pay.get('slot') or '-'}"]
            ),
            "",
            f"অনুমোদন বা বাতিল: {site['where'].split('#')[0]}#payment={pay.get('id')}",
            "",
            "শুধু এই ইমেইল দেখে অনুমোদন করবেন না। টাকা সত্যিই এসেছে কি না আগে দেখুন।",
        ]
    mail = EmailMessage(policy=mailer._MAIL_POLICY)
    mail["Subject"] = f"{site['label']}: {subject}"
    mail["From"] = formataddr(("PraniMedix", mailer.from_address()))
    mail["To"] = site["to"]()
    mail.set_content("\n".join(lines))
    return mail


def send_review_alert(name: str, token: UUID) -> bool:
    site = SITES[name]
    if not mailer.email_delivery_configured():  # keep the token unused
        logger.error("Review alert not sent: no email provider is configured.")
        return False
    review = read_review(site, token)
    if not review:
        return False
    build = build_payment_message if "rpc" in site else build_message
    mailer._send_email_message(build(site, review), timeout=15)
    return True
