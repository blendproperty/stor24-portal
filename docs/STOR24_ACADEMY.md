# STOR24 Training Academy

## Sharing after release

1. Sign in as an organisation owner and complete two-step verification. Go to **Facility operations → Training Academy → Team dashboard**.
2. Find an active staff account by name or store. Set **Learner** to enrol the staff member in both complete courses. **Manager** also enables progress reporting within their current operations management scope. Check that the new role is displayed.
3. Share the signed-in portal link ending in `/operations/academy` with those staff. Do not distribute the source HTML or offline copies. A forwarded link still requires an eligible staff login and Academy membership. Copies printed or downloaded by authorised staff cannot be recalled.
4. To withdraw access select **No access**. This preserves learning records. A current organisation owner always has access. Staff need `operations.view` and delegated managers also need `operations.manage`. Training never grants permissions for live business actions. Enrol only staff approved to read the full syllabus, including administrative procedures.

## Learning and reporting

* **My learning** shows 9 Operations sections and 4 Troubleshooting sections. Start or continue at the next missing activity. Expand a section for lesson links. Open each Learn step, attempt each Practice exercise and answer troubleshooting knowledge checks. Blueprints and Cheatsheets are optional references.
* Wait for **Saved** before leaving. If a save fails, stay on the tab, check the connection and sign-in, then choose **Retry**. Pending events are held in memory. Prior progress in standalone files is excluded.
* Each required activity counts once for participation. Accuracy is correct answers divided by submitted attempts, including retries. Opening a step records a visit. It cannot prove attention, understanding or time spent. The course review checkmarks are separate from participation.
* The last required activity creates one numbered award per person, course edition and section. Open the PDF link there or in My learning. A QR code links to private verification when APP_URL is configured. Authorised managers can also access awards. Issuance and PDF downloads are audited. The certificate recognises participation only.
* **Team dashboard** includes the signed-in owner or manager. Managers see enrolled learners who share at least one authorised store, with each person's overall training progress. Only organisation owners can edit enrolment. Review lesson counts, attempts, accuracy, last activity and certificate dates by expanding the employee and section.

## Release and validation

Use the existing release pipeline with migration `20261215083000_training_academy`. Verify the runtime role has the required access to AcademyMember and AcademyProgress and the normal audit and download controls. Confirm APP_URL matches the HTTPS staff origin exactly. Keep the HTML and Academy bridge outside public static assets. Verify the Docker image contains the two course documents, private bridge, Satoshi font and official logo.

Pilot with an owner, a learner, an unenrolled employee and managers from different stores. Check denied access, multiple devices, retry behaviour, certificate accuracy, QR sign-in, withdrawal and retention. Review staff privacy and training content before general enrolment. Existing production data and external systems are unnecessary for the pilot.

For local validation use the repository's isolated PostgreSQL bootstrap for an empty test database. Run `tsx --test tests/academy.test.ts` and the isolated `tests/integration/academy.test.ts` with MERCHANDISE_DB_TEST set to isolated-ci. Never run test fixtures on a live database.

When changing assessed activities, review the edition in `src/lib/academy.ts`. Changing it starts fresh participation records. Issued records retain their ID and issue details. Keep lesson identifiers, task order, course JSON and demonstration sequences aligned. The Academy shell tutorial is excluded from the assessed course.
