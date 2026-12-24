# Proposed changes to the privacy policy (draft, not live)

Status: waiting for the owner's approval, and a legal review before launch. The live text in `server/privacy.html` is unchanged.

To publish: put the approved wording in `server/privacy.html` and, for the last section, `server/terms.html`. Then set the new
version and dates in `server/domain/policy-version.ts`. The pages and the version stored with each sign-up both read that file.

People who signed up before the change agreed to the older text. Decide whether they are told or asked again; the app has no
screen for that today.

## 1. The phone number after an order

The live text says the customer keeps seeing the captain's number after the order ends. The server hides both numbers one day
after an order ends (`partyPhones` in `server/main.ts`).

- **English, replaces the second bullet of "Who sees it":** Customers see the assigned captain's name, vehicle type and plate in
  their order, including after it ends. Phone numbers are visible to both sides while the order is active and for one day after it
  ends, then hidden. A fresh captain position is shown only while the order is active.
- **العربية:** يرى الزبون اسم الكابتن ونوع مركبته ورقم لوحتها في طلبه، حتى بعد انتهائه. تظهر أرقام الهواتف للطرفين خلال الطلب
  وليوم واحد بعد انتهائه، ثم تُخفى. يظهر موقع الكابتن الحديث فقط خلال الطلب الجاري.

## 2. Messages in an order, and messages to support

Not mentioned today. The two sides of an order can read their messages while it is active and for one day after; Wind staff can
read them later. Support conversations stay until the account is deleted, when the person's own words are cleared.

- **English, new bullet in "What we collect":** **Messages:** what you write to the captain or customer of an order, and what you
  write to Wind support in the app. The two sides read an order's messages while it is active and for one day after it ends. Wind
  staff can read both kinds to help you and to handle safety reports. Deleting your account clears the words you wrote.
- **العربية:** **الرسائل:** ما تكتبه للكابتن أو الزبون ضمن الطلب، وما تكتبه لدعم ويند داخل التطبيق. يقرأ الطرفان رسائل الطلب
  خلاله وليوم واحد بعد انتهائه. ويستطيع فريق ويند قراءة النوعين لمساعدتك ومتابعة بلاغات السلامة. عند حذف حسابك نمسح ما كتبته.

## 3. Shops and their photos

Not mentioned today. A shop gives its name, type, place, phone and licence number, and may add photos. Photos are public: anyone
with the picture's address can open it. Location and camera details inside the photo file are removed when it is uploaded.

- **English, new bullet in "What we collect":** **Shops:** a shop owner gives the shop's name, type, location, phone number and
  licence number, its items and prices, and optional photos. Customers see the shop's name, location, items and photos; the
  licence is seen only by Wind staff. Photos are public. Location and camera details inside a photo file are removed when it is
  uploaded. When you order from a shop, the shop sees your items and any note you write for it, and the captain sees your delivery
  address and phone number. Deleting the owner's account removes the photos, phone number and licence, and the shop's name stays
  on past orders.
- **العربية:** **المحلات:** يقدّم صاحب المحل اسمه ونوعه وموقعه ورقم هاتفه ورقم رخصته، والأصناف وأسعارها، وصورًا اختيارية.
  يرى الزبائن اسم المحل وموقعه وأصنافه وصوره، ولا يرى الرخصة إلا فريق ويند. الصور عامة، ونحذف من ملف الصورة بيانات الموقع
  والكاميرا عند رفعها. عندما تطلب من محل يرى المحل أصنافك وملاحظتك له، ويرى الكابتن عنوان التسليم ورقم هاتفك. حذف حساب
  صاحب المحل يزيل الصور ورقم الهاتف والرخصة، ويبقى اسم المحل في الطلبات السابقة.

## 4. Captains: car details and papers

The live text says "for drivers the vehicle type". Sign-up also asks for the make, colour, year, seats and plate. While papers are
optional, staff may record that they saw a paper: its kind, its end date and a reference, never a picture.

- **English, replaces "and for drivers the vehicle type":** and, for captains, the vehicle's type, make, colour, year, number of
  seats and plate. If Wind checks a captain's papers, we record which paper was seen, the date it ends and a reference, not a copy.
- **العربية:** وللكابتن نوع المركبة وطرازها ولونها وسنة صنعها وعدد مقاعدها ورقم لوحتها. إذا راجع ويند أوراق الكابتن نسجّل نوع
  الورقة وتاريخ انتهائها ومرجعًا لها، لا نسخة عنها.

## 5. Sign-in records

Not mentioned today.

- **English, new sentence in "Account":** To stop password guessing we keep scrambled records of recent sign-in addresses for up
  to 90 days.
- **العربية:** لمنع تخمين كلمات المرور نحتفظ بسجلات مشفّرة لعناوين الدخول الأخيرة لمدة أقصاها 90 يومًا.

## 6. Words

The app says "captain" («كابتن»); the policy says "driver" («السائق»). Use one word in the new text.

The terms page speaks only of parcels and has no date in its English half. Rides and shop orders need a sentence each, which is a
decision for the owner and a lawyer, so no wording is proposed here.
