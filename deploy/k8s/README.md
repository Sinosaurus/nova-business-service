# Kubernetes deployment layout

REST is the default runtime. Apply the base manifests for services that expose APIs directly to frontend and microservice callers through the corporate gateway:

```bash
kubectl apply -f deploy/k8s/serviceaccount.yaml
kubectl apply -f deploy/k8s/configmap.yaml
kubectl apply -f deploy/k8s/deployment.yaml
kubectl apply -f deploy/k8s/pdb.yaml
kubectl apply -f deploy/k8s/hpa.yaml
```

Review and adapt `networkpolicy.example.yaml` before applying it. Its selectors assume the gateway namespace carries `networking.nova-cbb.io/ingress=true`; the REST Service must not be exposed directly outside that trust boundary.

The platform egress peer deliberately combines `namespaceSelector` and `podSelector` in the same
entry. Splitting them into two list items broadens the rule to a union and can allow every Pod in a
selected namespace. Replace the example workload labels with the labels verified in the target
cluster, then test both allowed traffic and denied gateway-bypass traffic before release.

Only when frontend aggregation, channel-specific DTOs, or orchestration justify a BFF, build the Web image and apply:

```bash
kubectl apply -f deploy/k8s/web.optional.yaml
```

The optional manifest includes the Web ServiceAccount, ConfigMap, Deployment, Service, HPA, PDB, and NetworkPolicy. Create the `microservices-web` Secret and Apollo AppId before enabling it. Web remains independently releasable and must call REST through the approved gateway route.

Database migrations are a separate release step using `migration-job.yaml`; application Pods never run migrations automatically.
