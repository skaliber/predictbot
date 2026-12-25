# Propunere (neimplementată): ce ar ajuta pe server

Clientul merge fără ele.

- **PredictCamp API**: `GET /builders?date=&include=unavailable` ar da și meciurile fără builder, cu `detailed_reason`; ar scuti un apel pe meci.
  Un câmp `match.status` în listă ar arăta meciurile anulate înainte de reglare.
- **Serverul /bets**: un bloc opțional `builders[]` pe rulare, doar pentru afișare în `report`, ar păstra builderele arătate pe orice mașină, nu doar în
  `data/builders/` local. Nu ar intra în dosarele consiliului sau ale votului.
