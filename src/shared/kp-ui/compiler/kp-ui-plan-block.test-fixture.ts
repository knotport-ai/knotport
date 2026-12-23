/** One block that uses every tag, with sample data. */
export const KP_UI_PLAN_BLOCK = `<State plan="team" seats=18 annual=true
  rate={plan == "team" ? 24 : plan == "scale" ? 49 : 12}
  monthly={seats * rate} />
<Heading level=3>Hosting for {seats} people</Heading>
<Grid cols=2>
  <Metric label="Monthly cost" value={fmt(monthly, "usd")} hint={seats + " seats"} />
  <Metric label="Per year" value={fmt(monthly * (annual ? 10 : 12), "usd")} delta={annual ? "2 months free" : null} tone="success" />
</Grid>
<Row justify="between">
  <Slider bind="seats" label="Seats" min=1 max=60 />
  <Toggle bind="annual" label="Bill annually" hint="2 months free" />
</Row>
<Tabs bind="view">
  <Tab label="Compare">
    <Table highlight={plan} filter={query}>
| Plan | Seats | Cost |
|------|------:|-----:|
| Starter | 10 | {fmt(seats * 12, "usd")} |
| Team | 50 | {fmt(seats * 24, "usd")} |
    </Table>
    <TextInput bind="query" label="Find a plan" placeholder="Type a name" />
  </Tab>
  <Tab label="Cost">
    <Chart type="bar" title="Cost by plan" format="usd" highlight={plan} data={[["starter", seats * 12], ["team", seats * 24]]} />
  </Tab>
</Tabs>
<Accordion>
  <Section title="What changes">
    <Diff file="plan.json">
-"plan": "starter"
+"plan": "team"
    </Diff>
  </Section>
</Accordion>
<ChoiceGroup bind="plan" label="Plan">
  <Choice value="starter" label="Starter" hint={fmt(seats * 12, "usd")} />
  <Choice value="team" label="Team" hint={fmt(seats * 24, "usd")} badge="Fits usage" />
</ChoiceGroup>
<Stack gap="sm" surface="tonal">
  <Callout tone="warning" title="Check first" when={seats > 50}>Team stops at 50 seats.</Callout>
  <Text tone="muted">Billing for **{plan}** starts <Badge tone="info">today</Badge></Text>
  <Button action="apply_plan" tone="primary" send={{plan, seats, annual}}>Apply plan</Button>
</Stack>`
