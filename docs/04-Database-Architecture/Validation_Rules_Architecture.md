# TASK-DB-015: Database Validation Rules & Geographic Boundary Architecture

## Reusable Validators (`backend/utils/validators/`)

- `mobileValidator.js`: 10-digit Indian mobile validation (`/^[6-9]\d{9}$/`) integrated on `User.phone` / `mobileNumber` virtual.
- `emailValidator.js`: Structural local-part + hostname domain/TLD validation (trimmed, lowercased) without provider allowlists or DNS checks, integrated on `User.email`.
- `coordinateValidator.js`: Finite latitude (`-90..90`) and longitude (`-180..180`) checks delegated from `geoLocation.js` for `Complaint.location` and `Attendance.location`.
- `municipalBoundaryValidator.js`: Supports rectangular bounding box (`MUNICIPAL_BOUNDARY_MIN_LAT`, `MAX_LAT`, `MIN_LNG`, `MAX_LNG`) and ray-casting point-in-polygon (`MUNICIPAL_BOUNDARY_POLYGON_JSON`).
  - **Current Status**: Official municipality boundaries are **not yet configured** in `.env`, so validation defaults to `COORDINATE_RANGE_ONLY` mode without inventing boundary coordinates.
- `textSanityValidator.js`: Whitespace/length/type validation preserving English and Malayalam Unicode text.

## Update Operations & Error Responses

- `User`, `Complaint`, and `Attendance` automatically enable `runValidators: true` on `findOneAndUpdate`, `updateOne`, and `updateMany`.
- `backend/middleware/errorHandler.js` formats Mongoose `ValidationError` into HTTP `400` JSON:

```json
{
  "success": false,
  "message": "Validation failed",
  "field": "phone",
  "code": "VALIDATION_ERROR",
  "errors": [{ "field": "phone", "message": "Please enter a valid 10-digit Indian mobile number." }]
}
```
