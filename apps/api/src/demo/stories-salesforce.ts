/** Stories of the demo's lumen-salesforce tasks (stories.ts). */
import { create, edit, type Stories } from './story.js';

const classes = 'force-app/main/default/classes';
const lwc = 'force-app/main/default/lwc/lumenNotes';

export const salesforceStories: Stories = {
  'Bulk-safe Contact trigger handler in Apex': {
    brief: `The Contact trigger fails with “Too many SOQL queries” on data loads.

- [ ] 200 records in one transaction
- [ ] One query and one enqueue per batch
- [ ] Logic in a handler, not in the trigger`,
    intro: 'I’ll look for queries inside loops first; that is the usual cause of this error.',
    search: 'for \\(Contact',
    reads: ['force-app/main/default/triggers/ContactTrigger.trigger'],
    found:
      'Confirmed: the trigger queries the note link once per Contact, so 101 records are enough to fail.',
    files: [
      edit(
        'force-app/main/default/triggers/ContactTrigger.trigger',
        1,
        `
 trigger ContactTrigger on Contact (after update) {
-    for (Contact c : Trigger.new) {
-        Lumen_Link__c link = [SELECT Note_Id__c FROM Lumen_Link__c WHERE Contact__c = :c.Id];
-        LumenSyncService.push(link.Note_Id__c, c.Name);
-    }
+    ContactTriggerHandler.afterUpdate(Trigger.new, Trigger.oldMap);
 }
`,
      ),
      create(
        `${classes}/ContactTriggerHandler.cls`,
        `
public with sharing class ContactTriggerHandler {
    public static void afterUpdate(List<Contact> contacts, Map<Id, Contact> oldMap) {
        Set<Id> renamed = new Set<Id>();
        for (Contact c : contacts) {
            if (c.Name != oldMap.get(c.Id).Name) {
                renamed.add(c.Id);
            }
        }
        if (renamed.isEmpty()) {
            return;
        }
        List<Lumen_Link__c> links = [
            SELECT Note_Id__c, Contact__r.Name
            FROM Lumen_Link__c
            WHERE Contact__c IN :renamed
            WITH USER_MODE
        ];
        if (!links.isEmpty()) {
            System.enqueueJob(new LumenPushJob(links));
        }
    }
}
`,
      ),
    ],
    check: {
      command: 'sf apex run test --class-names ContactTriggerHandlerTest --code-coverage --wait 10',
      output:
        'ContactTriggerHandlerTest.updatesTwoHundred     Pass  1204ms\nContactTriggerHandlerTest.ignoresOtherChanges   Pass  310ms\n\nOutcome  Passed\nCoverage 96%',
    },
    tests: { suite: 'Apex', passed: 8, coverage: 96 },
    answer: `The trigger handles **200 Contacts in one transaction** with one query and one queued job.

- The logic is in \`ContactTriggerHandler\`; the trigger is one line.
- It does nothing when the name did not change, which is most updates.
- Coverage of the handler is 96%.`,
    note: 'Triggers here only call a handler class; tests always use 200 records.',
  },
  'Lumen notes LWC on the Contact page': {
    brief: `Sales wants to read a contact’s notes without leaving Salesforce.

- [ ] The five newest notes on the Contact page
- [ ] Loading, empty and error states
- [ ] Respects field and record access`,
    intro: 'I’ll check what the sync service already offers the component.',
    search: '@AuraEnabled',
    reads: [`${classes}/LumenSyncService.cls`],
    found:
      'There is no method to read notes yet. A cacheable one lets the page use the wire service.',
    files: [
      create(
        `${classes}/LumenNotesController.cls`,
        `
public with sharing class LumenNotesController {
    @AuraEnabled(cacheable=true)
    public static List<Lumen_Note__c> newest(Id contactId) {
        return [
            SELECT Id, Name, Summary__c, Edited_At__c, Url__c
            FROM Lumen_Note__c
            WHERE Contact__c = :contactId
            WITH USER_MODE
            ORDER BY Edited_At__c DESC
            LIMIT 5
        ];
    }
}
`,
      ),
      create(
        `${lwc}/lumenNotes.js`,
        `
import { LightningElement, api, wire } from 'lwc';
import newest from '@salesforce/apex/LumenNotesController.newest';

export default class LumenNotes extends LightningElement {
    @api recordId;
    @wire(newest, { contactId: '$recordId' }) notes;

    get isLoading() {
        return !this.notes.data && !this.notes.error;
    }
    get isEmpty() {
        return this.notes.data?.length === 0;
    }
}
`,
      ),
      create(
        `${lwc}/lumenNotes.html`,
        `
<template>
    <lightning-card title="Lumen notes" icon-name="standard:note">
        <lightning-spinner lwc:if={isLoading} alternative-text="Loading notes"></lightning-spinner>
        <p lwc:elseif={notes.error}>The notes could not be loaded. Refresh the page to try again.</p>
        <p lwc:elseif={isEmpty}>No notes about this contact yet.</p>
        <template lwc:else for:each={notes.data} for:item="note">
            <a key={note.Id} href={note.Url__c} target="_blank">{note.Name}</a>
        </template>
    </lightning-card>
</template>
`,
      ),
    ],
    check: {
      command: 'npm run test:unit -- lumenNotes',
      output:
        'PASS lumenNotes.test.js\n  ✓ shows five notes\n  ✓ shows the empty text\n  ✓ shows the error text\n\nTests: 3 passed, 3 total',
    },
    tests: { suite: 'LWC', passed: 3, coverage: 94 },
    answer: `The Contact page has a **Lumen notes** card with the five newest notes, and texts for loading, empty and failed.

The query runs in user mode, so people see only the notes and fields they may see. The answer is cached; a refresh of the page reads it again.`,
    comment:
      'To try it: open any contact in the UAT sandbox. Ana Silva has six notes, Tom Berg has none.',
  },
  'Apex test coverage for LumenSyncService to 90%': {
    brief: `Coverage is 71%, and the error paths are what is missing.

- [ ] At least 90%, with real assertions
- [ ] Callouts mocked`,
    intro: 'I’ll get the uncovered lines first, so each new test has a reason.',
    search: 'LumenSyncServiceTest',
    reads: [`${classes}/LumenSyncService.cls`],
    found: 'All uncovered lines are failures: a 401, a 429 and an answer that is not JSON.',
    files: [
      edit(
        `${classes}/LumenSyncServiceTest.cls`,
        48,
        `
+    @IsTest
+    static void marksTheLinkWhenSignedOut() {
+        Test.setMock(HttpCalloutMock.class, new LumenMock(401, '{"code":"signed_out"}'));
+        Lumen_Link__c link = LumenTestData.link();
+        Test.startTest();
+        LumenSyncService.push(new List<Lumen_Link__c>{ link });
+        Test.stopTest();
+        link = [SELECT Sync_Status__c FROM Lumen_Link__c WHERE Id = :link.Id];
+        Assert.areEqual('Signed out', link.Sync_Status__c);
+    }
+
+    @IsTest
+    static void triesAgainLaterOnALimit() {
+        Test.setMock(HttpCalloutMock.class, new LumenMock(429, '{}'));
+        Lumen_Link__c link = LumenTestData.link();
+        Test.startTest();
+        LumenSyncService.push(new List<Lumen_Link__c>{ link });
+        Test.stopTest();
+        link = [SELECT Retry_At__c FROM Lumen_Link__c WHERE Id = :link.Id];
+        Assert.isNotNull(link.Retry_At__c, 'A limit must plan another try');
+    }
 }
`,
      ),
    ],
    check: {
      command: 'sf apex run test --class-names LumenSyncServiceTest --code-coverage --wait 10',
      output:
        'LumenSyncServiceTest.marksTheLinkWhenSignedOut  Pass  402ms\nLumenSyncServiceTest.triesAgainLaterOnALimit   Pass  377ms\n\nOutcome  Passed\nCoverage 93%',
    },
    tests: { suite: 'Apex', passed: 14, coverage: 93 },
    answer: `Coverage of \`LumenSyncService\` went from **71% to 93%**. The new tests cover what happens when Lumen refuses, limits or sends nonsense.

One test found a real gap: a 429 planned no second try. I fixed that line in the service as well.`,
  },
  'Sync note edits from Salesforce back to Lumen': {
    brief: `An edit made in Salesforce is lost at the next sync.

- [ ] Edits reach Lumen within a minute
- [ ] When both sides changed, nobody loses text
- [ ] No endless loop between the two`,
    intro: 'I’ll read how the sync works today, then write the plan. I won’t change anything yet.',
    search: 'Lumen_Note__c',
    reads: [`${classes}/LumenSyncService.cls`, `${classes}/LumenPushJob.cls`],
    found:
      'The one-way sync already stores the edit time per note, and that is enough to notice a conflict.',
    answer: `The plan is ready for you. The point to decide is **what happens when both sides changed the same note**: I suggest keeping Lumen’s text and saving the other one as a second version.

I changed no files. Once you approve it, I start with step 1.`,
    plan: `# Sync note edits back to Lumen

**Goal:** an edit in Salesforce reaches Lumen within a minute, and no text is lost.

## Steps

1. **Notice edits.** An after-update trigger on \`Lumen_Note__c\` calls a handler. It skips changes the sync itself made (\`Synced_By__c\`), so the two sides cannot start a loop.
2. **Send them.** \`LumenPushJob\` (Queueable) sends up to 100 notes per callout to \`PATCH /v1/notes\`.
3. **Handle conflicts.** Lumen answers 409 when its note is newer. The Salesforce text is then saved as a version of that note.
4. **Show the state.** The card on the Contact page says “Saving…”, “Saved” or “Saved as a version”.

## Files

- \`LumenNoteTriggerHandler.cls\` and its trigger (new)
- \`LumenPushJob.cls\`, \`LumenSyncService.cls\`
- \`lwc/lumenNotes\`

## Tests

200 edits in one transaction, a conflict, a sync that must not echo, and a callout that fails.

## To decide

When both sides changed: keep Lumen’s text and save the other as a version (my suggestion), or let the newest edit win?
`,
  },
  'Apex batch job for nightly Account sync': {
    brief: `Accounts change in bulk at night, and the hourly sync cannot keep up.

- [ ] Works for 500,000 Accounts
- [ ] A failed batch does not stop the rest
- [ ] A summary when it is done`,
    intro: 'I’ll check the limits first: how many callouts each batch may make decides its size.',
    search: 'Database.Batchable',
    reads: [`${classes}/LumenSyncService.cls`],
    found: 'The API takes 100 records per call, so a scope of 100 means one callout per batch.',
    files: [
      create(
        `${classes}/AccountSyncBatch.cls`,
        `
public with sharing class AccountSyncBatch implements
    Database.Batchable<SObject>, Database.AllowsCallouts, Database.Stateful {
    private Integer sent = 0;
    private Integer failed = 0;

    public Database.QueryLocator start(Database.BatchableContext context) {
        return Database.getQueryLocator([
            SELECT Id, Name, Website
            FROM Account
            WHERE LastModifiedDate = LAST_N_DAYS:1
        ]);
    }

    public void execute(Database.BatchableContext context, List<Account> accounts) {
        // One callout per scope of 100; a refused scope is counted and the next one still runs.
        if (LumenSyncService.pushAccounts(accounts)) {
            sent += accounts.size();
        } else {
            failed += accounts.size();
        }
    }

    public void finish(Database.BatchableContext context) {
        LumenLog.info('Account sync: ' + sent + ' sent, ' + failed + ' failed');
    }
}
`,
      ),
      create(
        `${classes}/AccountSyncSchedule.cls`,
        `
public with sharing class AccountSyncSchedule implements Schedulable {
    public void execute(SchedulableContext context) {
        Database.executeBatch(new AccountSyncBatch(), 100);
    }
}
`,
      ),
    ],
    check: {
      command: 'sf apex run test --class-names AccountSyncBatchTest --code-coverage --wait 10',
      output:
        'AccountSyncBatchTest.sendsOneHundredPerCall   Pass  1610ms\nAccountSyncBatchTest.goesOnAfterAFailure      Pass  890ms\n\nOutcome  Passed\nCoverage 95%',
    },
    tests: { suite: 'Apex', passed: 5, coverage: 95 },
    answer: `A nightly batch sends the Accounts changed in the last day, **100 per callout**.

- A scope that fails is counted, and the rest goes on.
- The summary goes to the Lumen log.
- It reads through a query locator, so 500,000 records are within the limits.

It is not scheduled yet. For 2 AM: \`System.schedule('Lumen accounts', '0 0 2 * * ?', new AccountSyncSchedule());\``,
  },
  'Add SOQL query limits guard to the sync service': {
    brief: `Customers with many triggers of their own run out of queries because of us.

- [ ] Stop before the limit, never after it
- [ ] The rest runs in a new transaction`,
    intro: 'I’ll count what one sync call uses, so the reserve is a number and not a guess.',
    search: 'Limits.getQueries',
    reads: [`${classes}/LumenPushJob.cls`],
    found:
      'One round uses three queries. A reserve of 20 leaves room for the customer’s own triggers.',
    files: [
      edit(
        `${classes}/LumenSyncService.cls`,
        61,
        `
+    /** Queries we leave to the customer's own triggers in the same transaction. */
+    private static final Integer RESERVED_QUERIES = 20;
+
+    private static Boolean hasRoom() {
+        return Limits.getLimitQueries() - Limits.getQueries() > RESERVED_QUERIES;
+    }
+
     public static void push(List<Lumen_Link__c> links) {
-        for (List<Lumen_Link__c> part : chunks(links, 100)) {
-            send(part);
+        List<List<Lumen_Link__c>> parts = chunks(links, 100);
+        while (!parts.isEmpty() && hasRoom()) {
+            send(parts.remove(0));
+        }
+        if (!parts.isEmpty()) {
+            System.enqueueJob(new LumenPushJob(flatten(parts)));
         }
     }
`,
      ),
    ],
    check: {
      command: 'sf apex run test --class-names LumenSyncServiceTest --code-coverage --wait 10',
      output:
        'LumenSyncServiceTest.leavesQueriesForOthers   Pass  720ms\nLumenSyncServiceTest.continuesInAJob          Pass  655ms\n\nOutcome  Passed\nCoverage 94%',
    },
    tests: { suite: 'Apex', passed: 16, coverage: 94 },
    answer: `The sync now stops while **20 queries are still free** and sends the rest in a new transaction.

Nothing is lost: what does not fit goes to \`LumenPushJob\`, which starts with fresh limits. Two tests use up the queries on purpose to show it.`,
  },
  'Plan the connector security review': {
    brief: `Before the connector goes to customers.

- [ ] What Salesforce’s review asks for
- [ ] Who does what, in which order`,
    intro:
      'I’ll go through the connector the way a reviewer would: data in, data out, and who may see it.',
    search: 'without sharing',
    reads: [`${classes}/LumenSyncService.cls`, `${classes}/LumenNotesController.cls`],
    found:
      'The queries run in user mode. The open points are the stored secret and the scan report.',
    check: {
      command: 'sf code-analyzer run --workspace force-app --rule-selector AppExchange',
      output: 'Scanned 14 files\n\n0 critical, 2 moderate, 5 low',
    },
    answer: `The plan has **five steps, and two of them block the rest**: moving the secret into a Named Credential, and fixing the two moderate findings.

The scan found nothing critical. The plan is attached.`,
    deliverable: {
      name: 'security-review-plan.md',
      title: 'Plan for the connector’s security review',
      content: `# Connector security review

| # | Step | Who | Blocks the rest |
| --- | --- | --- | --- |
| 1 | Move the API secret into a Named Credential | Hedy | Yes |
| 2 | Fix the two moderate scan findings | Hedy | Yes |
| 3 | Check access: user mode in every query | Alan | No |
| 4 | Write down which data leaves the org | Kay | No |
| 5 | Run the scan again and file the report | Margaret | No |

**Scan today:** 0 critical, 2 moderate, 5 low.
`,
    },
  },
};
