using FUD.Common;
using FUD.DTOs.Facilities.Equipment;
using FUD.Models;
using FUD.Repositories.Interfaces.Facilities;
using FUD.Services.Interfaces.Facilities;
using Microsoft.EntityFrameworkCore;

namespace FUD.Services.Facilities
{
    public class EquipmentService : IEquipmentService
    {
        private readonly IEquipmentRepository _repo;
        private readonly FudContext _context;

        public EquipmentService(IEquipmentRepository repo, FudContext context)
        {
            _repo = repo;
            _context = context;
        }

        public async Task<PagedResult<EquipmentDto>> GetAllAsync(EquipmentQueryDto query)
        {
            var (items, total) = await _repo.GetAllAsync(query);
            return new PagedResult<EquipmentDto>
            {
                Items = items.Select(MapToDto),
                TotalCount = total,
                Page = query.Page,
                PageSize = query.PageSize
            };
        }

        public async Task<EquipmentDto?> GetByIdAsync(int id)
        {
            var item = await _repo.GetByIdAsync(id);
            return item == null ? null : MapToDto(item);
        }

        public async Task<EquipmentDto> CreateAsync(CreateEquipmentDto dto, int? userId = null)
        {
            var existing = await _repo.GetByAssetCodeAsync(dto.AssetCode);
            if (existing != null)
            {
                throw new InvalidOperationException($"Mã thiết bị '{dto.AssetCode}' đã tồn tại trong hệ thống (Duplicate Asset Code)");
            }

            await ValidateBedAssignmentAsync(dto.RoomId, dto.BedId, dto.CatalogId);

            var equip = new Equipment
            {
                AssetCode = dto.AssetCode,
                CatalogId = dto.CatalogId,
                RoomId = dto.RoomId,
                BedId = dto.BedId,
                Condition = string.IsNullOrWhiteSpace(dto.Condition) ? "Good" : dto.Condition,
                PurchaseDate = dto.PurchaseDate,
                Note = dto.Note
            };

            var created = await _repo.AddAsync(equip);

            // Audit Log
            await LogAuditAsync(userId, "CREATE", "Equipment", created.Id.ToString(), null, $"Tạo thiết bị {created.AssetCode}");

            var full = await _repo.GetByIdAsync(created.Id);
            return MapToDto(full ?? created);
        }

        private const string HiddenMarker = "[HIDDEN]";

        private static bool IsEquipmentHidden(Equipment e) =>
            !string.IsNullOrEmpty(e.Note) && e.Note.Contains(HiddenMarker, StringComparison.Ordinal);

        private async Task ValidateBedAssignmentAsync(int roomId, int? bedId, int catalogId, int? excludeEquipmentId = null)
        {
            if (!bedId.HasValue) return;

            if (!await _repo.BedBelongsToRoomAsync(bedId.Value, roomId))
            {
                throw new InvalidOperationException("Giường được chọn không thuộc phòng này.");
            }

            if (await _repo.HasActiveEquipmentOnBedAsync(bedId.Value, catalogId, excludeEquipmentId))
            {
                throw new InvalidOperationException("Giường này đã có đủ thiết bị loại này, không thể thêm hoặc chuyển vào.");
            }
        }

        public async Task<EquipmentDto> UpdateAsync(int id, UpdateEquipmentDto dto, int? userId = null)
        {
            var equip = await _repo.GetByIdAsync(id);
            if (equip == null) throw new KeyNotFoundException($"Thiết bị id {id} không tồn tại");
            if (IsEquipmentHidden(equip))
                throw new InvalidOperationException("Thiết bị đang bị ẩn, không thể chỉnh sửa.");

            await ValidateBedAssignmentAsync(dto.RoomId, dto.BedId, dto.CatalogId, id);

            var oldVal = $"Catalog: {equip.CatalogId}, Room: {equip.RoomId}, Bed: {equip.BedId}, Condition: {equip.Condition}";

            equip.CatalogId = dto.CatalogId;
            equip.RoomId = dto.RoomId;
            equip.BedId = dto.BedId;
            equip.Condition = dto.Condition;
            equip.PurchaseDate = dto.PurchaseDate;
            equip.Note = dto.Note;

            await _repo.UpdateAsync(equip);

            var newVal = $"Catalog: {equip.CatalogId}, Room: {equip.RoomId}, Bed: {equip.BedId}, Condition: {equip.Condition}";
            await LogAuditAsync(userId, "UPDATE", "Equipment", id.ToString(), oldVal, newVal);

            var full = await _repo.GetByIdAsync(id);
            return MapToDto(full ?? equip);
        }

        public async Task<EquipmentDto> MoveAsync(int id, MoveEquipmentDto dto, int? userId = null)
        {
            var equip = await _repo.GetByIdAsync(id);
            if (equip == null) throw new KeyNotFoundException($"Thiết bị id {id} không tồn tại");
            if (IsEquipmentHidden(equip))
                throw new InvalidOperationException("Thiết bị đang bị ẩn, không thể di chuyển.");

            await ValidateBedAssignmentAsync(dto.RoomId, dto.BedId, equip.CatalogId, id);

            var oldLoc = $"Room: {equip.RoomId}, Bed: {equip.BedId}";
            equip.RoomId = dto.RoomId;
            equip.BedId = dto.BedId;

            await _repo.UpdateAsync(equip);

            var newLoc = $"Room: {equip.RoomId}, Bed: {equip.BedId}";
            await LogAuditAsync(userId, "MOVE", "Equipment", id.ToString(), oldLoc, newLoc);

            var full = await _repo.GetByIdAsync(id);
            return MapToDto(full ?? equip);
        }

        public async Task<EquipmentDto> ChangeConditionAsync(int id, ChangeConditionDto dto, int? userId = null)
        {
            var equip = await _repo.GetByIdAsync(id);
            if (equip == null) throw new KeyNotFoundException($"Thiết bị id {id} không tồn tại");
            if (IsEquipmentHidden(equip))
                throw new InvalidOperationException("Thiết bị đang bị ẩn, không thể thay đổi tình trạng.");

            var oldCond = equip.Condition;
            equip.Condition = dto.Condition;

            await _repo.UpdateAsync(equip);

            await LogAuditAsync(userId, "CHANGE_CONDITION", "Equipment", id.ToString(), oldCond, dto.Condition);

            var full = await _repo.GetByIdAsync(id);
            return MapToDto(full ?? equip);
        }

        public async Task LiquidateAsync(int id, int? userId = null)
        {
            var equip = await _repo.GetByIdAsync(id);
            if (equip == null) throw new KeyNotFoundException($"Thiết bị id {id} không tồn tại");

            var wasHidden = IsEquipmentHidden(equip);
            if (wasHidden)
            {
                var cleaned = equip.Note!.Replace(HiddenMarker, string.Empty, StringComparison.Ordinal).Trim();
                equip.Note = string.IsNullOrEmpty(cleaned) ? null : cleaned;
            }
            else
            {
                equip.Note = string.IsNullOrWhiteSpace(equip.Note)
                    ? HiddenMarker
                    : $"{HiddenMarker} {equip.Note.Trim()}";
            }

            await _repo.UpdateAsync(equip);

            await LogAuditAsync(userId, "TOGGLE_VISIBILITY", "Equipment", id.ToString(), wasHidden ? "Hidden" : "Visible", wasHidden ? "Visible" : "Hidden");
        }

        public async Task<IEnumerable<EquipmentCatalogDto>> GetCatalogsAsync()
        {
            var list = await _repo.GetCatalogsAsync();
            return list.Select(c => new EquipmentCatalogDto
            {
                Id = c.Id,
                Category = c.Category,
                Name = c.Name,
                ActiveFlag = c.ActiveFlag,
                InUseCount = c.Equipment.Count(e => !IsEquipmentHidden(e))
            });
        }

        public async Task<EquipmentCatalogDto> CreateCatalogAsync(CreateEquipmentCatalogDto dto)
        {
            // Kiểm tra trùng (Category, Name) trước khi lưu
            var exists = await _context.EquipmentCatalogs
                .AnyAsync(c => c.Category == dto.Category && c.Name == dto.Name);
            if (exists)
                throw new InvalidOperationException($"Loại thiết bị '{dto.Name}' trong nhóm '{dto.Category}' đã tồn tại trong danh mục.");

            var cat = new EquipmentCatalog
            {
                Category = dto.Category,
                Name = dto.Name,
                ActiveFlag = true
            };
            var res = await _repo.AddCatalogAsync(cat);
            return new EquipmentCatalogDto
            {
                Id = res.Id,
                Category = res.Category,
                Name = res.Name,
                ActiveFlag = res.ActiveFlag,
                InUseCount = 0
            };
        }

        public async Task<bool> DeleteCatalogAsync(int id)
        {
            return await _repo.DeleteCatalogAsync(id);
        }

        public async Task<IEnumerable<LocationOptionDto>> GetLocationsAsync()
        {
            return await _repo.GetLocationsAsync();
        }

        public class TransferConflictException : Exception
        {
            public TransferConflictException(string message) : base(message) { }
        }

        public async Task<EquipmentDto> TransferAsync(int id, TransferEquipmentDto dto, int? userId)
        {
            await using var tx = await _context.Database.BeginTransactionAsync();

            var equip = await _context.Equipments
                .Include(e => e.Room)
                .Include(e => e.Catalog)
                .FirstOrDefaultAsync(e => e.Id == id)
                ?? throw new KeyNotFoundException("Không tìm thấy thiết bị.");

            if (dto.TargetRoomId == equip.RoomId)
                throw new InvalidOperationException("Phòng đích không được trùng với phòng hiện tại của thiết bị.");

            if (equip.BedId == null && dto.TargetBedId.HasValue)
                throw new InvalidOperationException("Thiết bị cấp phòng (đồ chung) chỉ được chuyển sang phòng, không thể chuyển vào giường.");

            if (equip.BedId != null && !dto.TargetBedId.HasValue)
                throw new InvalidOperationException("Thiết bị cấp giường chỉ được chuyển sang giường khác, không thể chuyển vào phòng không.");

            // Kiểm tra trạng thái sử dụng (chặn cứng nếu đang có sinh viên Active/Reserved)
            if (equip.BedId == null)
            {
                var sourceRoomOccupied = await _context.Residencies
                    .AnyAsync(r => r.Bed != null && r.Bed.RoomId == equip.RoomId && (r.Status == "Active" || r.Status == "Reserved"));
                if (sourceRoomOccupied)
                    throw new TransferConflictException("Không thể chuyển thiết bị khi phòng đang có sinh viên lưu trú/giữ chỗ.");
            }
            else
            {
                var sourceBedOccupied = await _context.Residencies
                    .AnyAsync(r => r.BedId == equip.BedId && (r.Status == "Active" || r.Status == "Reserved"));
                if (sourceBedOccupied)
                    throw new TransferConflictException("Thiết bị đang gắn với giường có sinh viên sử dụng/giữ chỗ, không thể chuyển.");
            }

            var targetRoom = await _context.Rooms.FirstOrDefaultAsync(r => r.Id == dto.TargetRoomId)
                ?? throw new InvalidOperationException("Phòng đích không tồn tại.");

            if (dto.TargetBedId.HasValue)
            {
                var targetBed = await _context.Beds.FirstOrDefaultAsync(b => b.Id == dto.TargetBedId.Value && b.RoomId == dto.TargetRoomId)
                    ?? throw new InvalidOperationException("Giường đích không thuộc phòng đích.");

                var targetBedOccupied = await _context.Residencies
                    .AnyAsync(r => r.BedId == dto.TargetBedId.Value && (r.Status == "Active" || r.Status == "Reserved"));
                if (targetBedOccupied)
                    throw new TransferConflictException("Giường đích đang có sinh viên sử dụng/giữ chỗ, không thể chuyển.");
            }

            // Kiểm tra định mức phòng đích (Room_Type_Equipments)
            var standardQty = await _context.RoomTypeEquipments
                .Where(rte => rte.RoomTypeId == targetRoom.RoomTypeId && rte.CatalogId == equip.CatalogId)
                .Select(rte => rte.StandardQuantity)
                .FirstOrDefaultAsync();

            if (standardQty > 0)
            {
                var currentCount = await _context.Equipments
                    .CountAsync(e => e.RoomId == dto.TargetRoomId && e.CatalogId == equip.CatalogId && e.Condition != "Liquidated");

                if (currentCount >= standardQty)
                {
                    if (dto.SwapWithEquipmentId.HasValue)
                    {
                        var swapEquip = await _context.Equipments
                            .FirstOrDefaultAsync(e => e.Id == dto.SwapWithEquipmentId.Value
                                && e.RoomId == dto.TargetRoomId
                                && e.CatalogId == equip.CatalogId
                                && (e.Condition == "Broken" || e.Condition == "Under repair"));

                        if (swapEquip == null)
                            throw new TransferConflictException("Thiết bị hoán đổi ở phòng đích không hợp lệ hoặc không ở trạng thái hỏng/đang sửa.");

                        var targetRoomOccupied = await _context.Residencies
                            .AnyAsync(r => r.Bed != null && r.Bed.RoomId == dto.TargetRoomId && (r.Status == "Active" || r.Status == "Reserved"));
                        if (targetRoomOccupied)
                            throw new TransferConflictException("Không thể hoán đổi khi phòng đích đang có sinh viên lưu trú/giữ chỗ.");

                        swapEquip.RoomId = equip.RoomId;
                        swapEquip.BedId = equip.BedId;
                        _context.Equipments.Update(swapEquip);
                    }
                    else
                    {
                        throw new TransferConflictException($"Phòng đích đã đủ định mức thiết bị loại này ({currentCount}/{standardQty}).");
                    }
                }
            }

            var oldRoomId = equip.RoomId;
            var oldBedId = equip.BedId;
            equip.RoomId = dto.TargetRoomId;
            equip.BedId = dto.TargetBedId;

            _context.Equipments.Update(equip);
            await _context.SaveChangesAsync();
            await tx.CommitAsync();

            await LogAuditAsync(
                userId,
                "TRANSFER",
                "Equipment",
                id.ToString(),
                $"RoomId={oldRoomId},BedId={oldBedId}",
                $"RoomId={dto.TargetRoomId},BedId={dto.TargetBedId}"
            );

            return new EquipmentDto
            {
                Id = equip.Id,
                AssetCode = equip.AssetCode,
                CatalogId = equip.CatalogId,
                Name = equip.Catalog?.Name ?? string.Empty,
                Category = equip.Catalog?.Category ?? string.Empty,
                RoomId = equip.RoomId,
                Location = targetRoom.RoomNumber,
                Condition = equip.Condition
            };
        }

        private async Task LogAuditAsync(int? userId, string action, string entity, string targetId, string? oldVal, string? newVal)
        {
            try
            {
                var audit = new AuditLog
                {
                    UserId = userId ?? 2,
                    ActionType = action,
                    TargetEntity = entity,
                    TargetId = targetId,
                    OldValue = oldVal,
                    NewValue = newVal,
                    CreatedAt = DateTime.UtcNow
                };
                await _context.AuditLogs.AddAsync(audit);
                await _context.SaveChangesAsync();
            }
            catch
            {
            }
        }

        private static EquipmentDto MapToDto(Equipment e)
        {
            string loc = string.Empty;
            if (e.Room != null)
            {
                var blockCode = e.Room.Block?.Code?.Trim() ?? "";
                var roomNum = (e.Room.RoomNumber ?? "").Trim();
                if (string.IsNullOrWhiteSpace(blockCode) || roomNum.StartsWith(blockCode, StringComparison.OrdinalIgnoreCase))
                {
                    loc = $"Phòng {roomNum}";
                }
                else
                {
                    loc = $"Phòng {blockCode} - {roomNum}";
                }

                if (e.Bed != null && !string.IsNullOrWhiteSpace(e.Bed.BedCode))
                {
                    loc = $"Giường {e.Bed.BedCode} - {loc}";
                }
            }

            return new EquipmentDto
            {
                Id = e.Id,
                CatalogId = e.CatalogId,
                Name = e.Catalog?.Name ?? "Thiết bị",
                Category = e.Catalog?.Category ?? "Chung",
                AssetCode = e.AssetCode,
                RoomId = e.RoomId,
                RoomNumber = e.Room?.RoomNumber,
                BedId = e.BedId,
                BedCode = e.Bed?.BedCode,
                Location = loc,
                Condition = e.Condition,
                IsHidden = IsEquipmentHidden(e),
                PurchaseDate = e.PurchaseDate,
                Note = e.Note,
                HasOpenTicket = false
            };
        }
    }
}
